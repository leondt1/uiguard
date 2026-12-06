import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq } from "drizzle-orm";
import {
  DEFAULT_GLOBAL_STYLE_PATTERNS,
  sanitizeRouteKey,
  type ResolvedUIGuardConfig,
} from "../schema/config.js";
import type {
  CreateProjectInput,
  ProjectAuthConfig,
  ProjectModelsConfig,
  ProjectRecord,
  ProjectWithStats,
  UpdateProjectInput,
} from "../schema/project.js";
import type {
  HitlStatus,
  OverallVerdict,
  ProjectMode,
  ProofBundle,
} from "../schema/proof-bundle.js";
import { type UIGuardDatabase } from "./db.js";
import {
  hitlDecisions,
  ignoreRegions,
  projects,
  runs,
  visualBaselines,
} from "./schema.js";

export type HitlDecisionType = Exclude<HitlStatus, "pending">;

export const DEFAULT_PROJECT_ID = "default";

export interface RunSummaryRecord {
  id: string;
  projectId: string;
  branch: string;
  commitSha: string;
  status: string;
  overallVerdict: string;
  durationMs: number;
  costUsd: number;
  createdAt: string;
}

export interface VisualBaselineRecord {
  id: string;
  projectId: string;
  route: string;
  viewportKey: string;
  imagePath: string;
  imageHash: string;
  approvedFromRunId: string;
  updatedAt: string;
}

export interface IgnoreRegionRecord {
  id: string;
  projectId: string;
  route: string;
  viewportKey: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  createdAt: string;
}

export interface HitlDecisionRecord {
  id: string;
  projectId: string;
  runId: string;
  route: string;
  decision: string;
  reason: string | null;
  patternFingerprint: string | null;
  createdAt: string;
}

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function slugifyProjectId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const rand = crypto.randomBytes(2).toString("hex");
  return `proj_${slug || "app"}_${rand}`;
}

function defaultModels(): ProjectModelsConfig {
  return {
    planner: {
      provider: process.env.UIGUARD_PLANNER_PROVIDER || "openai",
      id: process.env.UIGUARD_PLANNER_MODEL || "gpt-6.2-sol",
    },
    vision: {
      provider: process.env.UIGUARD_VISION_PROVIDER || "openai",
      id: process.env.UIGUARD_VISION_MODEL || "gpt-6.2-sol",
    },
  };
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToProjectRecord(row: typeof projects.$inferSelect): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    mode: (row.mode === "url_only" ? "url_only" : "repo") as ProjectMode,
    targetUrl: row.targetUrl,
    repoPath: row.repoPath ?? null,
    sourceDir: row.sourceDir ?? null,
    baseRef: row.baseRef,
    routes: safeParseJson<string[]>(row.routesJson, ["/"]),
    viewport: {
      width: row.viewportWidth,
      height: row.viewportHeight,
    },
    bombadilEnabled: row.bombadilEnabled !== 0,
    bombadilTimeLimit: row.bombadilTimeLimit,
    auth: safeParseJson<ProjectAuthConfig>(row.authJson, {
      headers: {},
      cookies: [],
    }),
    models: safeParseJson<ProjectModelsConfig>(row.modelsJson, defaultModels()),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function projectToResolvedConfig(
  project: ProjectRecord
): ResolvedUIGuardConfig {
  return {
    targetUrl: project.targetUrl.replace(/\/+$/, ""),
    baseRef: project.baseRef || "main",
    routes: project.routes.length > 0 ? project.routes : ["/"],
    sourceDir: project.mode === "repo" ? project.sourceDir ?? undefined : undefined,
    routeMap: {},
    globalStylePatterns: DEFAULT_GLOBAL_STYLE_PATTERNS,
    viewport: project.viewport,
    bombadil: {
      enabled: project.bombadilEnabled,
      timeLimit: project.bombadilTimeLimit || "20s",
      shrinkTimeLimit: "30s",
      shrinkParallelism: 2,
    },
    auth: {
      headers: project.auth.headers ?? {},
      cookies: project.auth.cookies ?? [],
      playwrightStorageState: project.auth.playwrightStorageState,
    },
    models: project.models,
  };
}

function recomputeVerdictAfterHitl(bundle: ProofBundle): ProofBundle {
  const activeUnexpected = bundle.visualDiffs.filter(
    (d) =>
      (d.verdict === "BREAKING_REGRESSION" || d.verdict === "NEEDS_REVIEW") &&
      d.hitlStatus !== "approved_baseline" &&
      d.hitlStatus !== "ignored_noise"
  );
  const confirmedOrBreaking = activeUnexpected.filter(
    (d) => d.verdict === "BREAKING_REGRESSION" || d.hitlStatus === "confirmed_bug"
  );
  const needsReview = activeUnexpected.filter(
    (d) => d.verdict === "NEEDS_REVIEW" && d.hitlStatus === "pending"
  );

  let overallVerdict: OverallVerdict = "PASS";
  if (bundle.bombadil.status === "error") {
    overallVerdict = "ENV_ERROR";
  } else if (bundle.bombadil.status === "violated" || confirmedOrBreaking.length > 0) {
    overallVerdict = "REGRESSION_DETECTED";
  } else if (needsReview.length > 0) {
    overallVerdict = "NEEDS_REVIEW";
  }

  return {
    ...bundle,
    overallVerdict,
    metrics: {
      ...bundle.metrics,
      unexpectedRegressions: confirmedOrBreaking.length,
    },
  };
}

export class UIGuardRepository {
  constructor(
    private readonly db: UIGuardDatabase,
    private readonly stateDir: string
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Projects CRUD & Stats
  // ───────────────────────────────────────────────────────────────────────────

  ensureDefaultProject(
    projectRoot: string,
    config: ResolvedUIGuardConfig
  ): ProjectRecord {
    const existing = this.getProject(DEFAULT_PROJECT_ID);
    if (existing) return existing;

    const folderName = path.basename(path.resolve(projectRoot)) || "Default Workspace";
    return this.createProject({
      id: DEFAULT_PROJECT_ID,
      name: folderName,
      description: "自动从当前工作区 .uiguard.json 导入的默认项目",
      mode: config.sourceDir ? "repo" : "repo",
      targetUrl: config.targetUrl,
      repoPath: path.resolve(projectRoot),
      sourceDir: config.sourceDir,
      baseRef: config.baseRef,
      routes: config.routes,
      viewport: config.viewport,
      bombadilEnabled: config.bombadil.enabled,
      bombadilTimeLimit: config.bombadil.timeLimit,
      auth: config.auth,
      models: config.models,
    });
  }

  getProject(projectId: string): ProjectRecord | undefined {
    const row = this.db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .get();
    return row ? rowToProjectRecord(row) : undefined;
  }

  listProjects(): ProjectRecord[] {
    return this.db
      .select()
      .from(projects)
      .orderBy(desc(projects.updatedAt))
      .all()
      .map(rowToProjectRecord);
  }

  listProjectsWithStats(): ProjectWithStats[] {
    const allProjects = this.listProjects();
    const allRuns = this.db
      .select({
        id: runs.id,
        projectId: runs.projectId,
        status: runs.status,
        overallVerdict: runs.overallVerdict,
        durationMs: runs.durationMs,
        costUsd: runs.costUsd,
        createdAt: runs.createdAt,
      })
      .from(runs)
      .orderBy(desc(runs.createdAt))
      .all();
    const allBaselines = this.db
      .select({ projectId: visualBaselines.projectId })
      .from(visualBaselines)
      .all();
    const allIgnores = this.db
      .select({ projectId: ignoreRegions.projectId })
      .from(ignoreRegions)
      .all();

    return allProjects.map((proj) => {
      const projRuns = allRuns.filter((r) => r.projectId === proj.id);
      const passedCount = projRuns.filter((r) => r.overallVerdict === "PASS").length;
      const totalCostUsd = Number(
        projRuns.reduce((sum, r) => sum + (r.costUsd || 0), 0).toFixed(6)
      );
      const baselineCount = allBaselines.filter((b) => b.projectId === proj.id).length;
      const ignoreRegionCount = allIgnores.filter((i) => i.projectId === proj.id).length;
      const latest = projRuns[0];

      return {
        ...proj,
        stats: {
          runCount: projRuns.length,
          passedCount,
          passRate:
            projRuns.length > 0
              ? Math.round((passedCount / projRuns.length) * 100)
              : 0,
          baselineCount,
          ignoreRegionCount,
          totalCostUsd,
          ...(latest
            ? {
                latestRun: {
                  id: latest.id,
                  status: latest.status,
                  overallVerdict: latest.overallVerdict,
                  durationMs: latest.durationMs,
                  costUsd: latest.costUsd,
                  createdAt: latest.createdAt,
                },
              }
            : {}),
        },
      };
    });
  }

  createProject(input: CreateProjectInput): ProjectRecord {
    const now = new Date().toISOString();
    const id = input.id?.trim() || slugifyProjectId(input.name);
    const routes =
      input.routes && input.routes.length > 0
        ? input.routes.map((r) => r.trim()).filter(Boolean)
        : ["/"];
    const auth: ProjectAuthConfig = {
      headers: input.auth?.headers ?? {},
      cookies: input.auth?.cookies ?? [],
      ...(input.auth?.playwrightStorageState
        ? { playwrightStorageState: input.auth.playwrightStorageState }
        : {}),
    };
    const defModels = defaultModels();
    const models: ProjectModelsConfig = {
      planner: input.models?.planner ?? defModels.planner,
      vision: input.models?.vision ?? defModels.vision,
    };

    const record = {
      id,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      mode: input.mode,
      targetUrl: input.targetUrl.trim().replace(/\/+$/, ""),
      repoPath: input.mode === "repo" ? input.repoPath?.trim() || null : null,
      sourceDir: input.mode === "repo" ? input.sourceDir?.trim() || null : null,
      baseRef: input.baseRef?.trim() || "main",
      routesJson: JSON.stringify(routes.length > 0 ? routes : ["/"]),
      viewportWidth: input.viewport?.width ?? 1280,
      viewportHeight: input.viewport?.height ?? 800,
      bombadilEnabled: input.bombadilEnabled === false ? 0 : 1,
      bombadilTimeLimit: input.bombadilTimeLimit?.trim() || "20s",
      authJson: JSON.stringify(auth),
      modelsJson: JSON.stringify(models),
      createdAt: now,
      updatedAt: now,
    };

    this.db.insert(projects).values(record).run();
    return rowToProjectRecord(record);
  }

  updateProject(projectId: string, patch: UpdateProjectInput): ProjectRecord | undefined {
    const existing = this.getProject(projectId);
    if (!existing) return undefined;

    const nextMode = patch.mode ?? existing.mode;
    const nextAuth: ProjectAuthConfig = {
      headers: patch.auth?.headers ?? existing.auth.headers,
      cookies: patch.auth?.cookies ?? existing.auth.cookies,
      playwrightStorageState:
        patch.auth?.playwrightStorageState !== undefined
          ? patch.auth.playwrightStorageState
          : existing.auth.playwrightStorageState,
    };
    const nextModels: ProjectModelsConfig = {
      planner: patch.models?.planner ?? existing.models.planner,
      vision: patch.models?.vision ?? existing.models.vision,
    };
    const nextRoutes =
      patch.routes !== undefined
        ? patch.routes.map((r) => r.trim()).filter(Boolean)
        : existing.routes;

    const updated = {
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      description:
        patch.description !== undefined ? patch.description : existing.description,
      mode: nextMode,
      targetUrl:
        patch.targetUrl !== undefined
          ? patch.targetUrl.trim().replace(/\/+$/, "")
          : existing.targetUrl,
      repoPath:
        nextMode === "url_only"
          ? null
          : patch.repoPath !== undefined
            ? patch.repoPath
            : existing.repoPath,
      sourceDir:
        nextMode === "url_only"
          ? null
          : patch.sourceDir !== undefined
            ? patch.sourceDir
            : existing.sourceDir,
      baseRef: patch.baseRef !== undefined ? patch.baseRef.trim() || "main" : existing.baseRef,
      routesJson: JSON.stringify(nextRoutes.length > 0 ? nextRoutes : ["/"]),
      viewportWidth: patch.viewport?.width ?? existing.viewport.width,
      viewportHeight: patch.viewport?.height ?? existing.viewport.height,
      bombadilEnabled:
        patch.bombadilEnabled !== undefined
          ? patch.bombadilEnabled
            ? 1
            : 0
          : existing.bombadilEnabled
            ? 1
            : 0,
      bombadilTimeLimit:
        patch.bombadilTimeLimit !== undefined
          ? patch.bombadilTimeLimit.trim() || "20s"
          : existing.bombadilTimeLimit,
      authJson: JSON.stringify(nextAuth),
      modelsJson: JSON.stringify(nextModels),
      updatedAt: new Date().toISOString(),
    };

    this.db.update(projects).set(updated).where(eq(projects.id, projectId)).run();
    return this.getProject(projectId);
  }

  deleteProject(projectId: string): boolean {
    const existing = this.getProject(projectId);
    if (!existing) return false;
    this.db.delete(runs).where(eq(runs.projectId, projectId)).run();
    this.db
      .delete(visualBaselines)
      .where(eq(visualBaselines.projectId, projectId))
      .run();
    this.db
      .delete(hitlDecisions)
      .where(eq(hitlDecisions.projectId, projectId))
      .run();
    this.db
      .delete(ignoreRegions)
      .where(eq(ignoreRegions.projectId, projectId))
      .run();
    const res = this.db.delete(projects).where(eq(projects.id, projectId)).run();
    return res.changes > 0;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Runs
  // ───────────────────────────────────────────────────────────────────────────

  createRunningRun(params: {
    id: string;
    projectId?: string;
    branch: string;
    commitSha: string;
    bundle: ProofBundle;
  }): void {
    const projectId = params.projectId ?? params.bundle.projectId ?? DEFAULT_PROJECT_ID;
    this.db
      .insert(runs)
      .values({
        id: params.id,
        projectId,
        branch: params.branch,
        commitSha: params.commitSha,
        status: "running",
        overallVerdict: params.bundle.overallVerdict,
        durationMs: 0,
        costUsd: 0,
        bundleJson: JSON.stringify({ ...params.bundle, projectId }),
        createdAt: params.bundle.createdAt,
      })
      .run();
  }

  saveCompletedRun(bundle: ProofBundle): void {
    const projectId = bundle.projectId ?? DEFAULT_PROJECT_ID;
    const normalizedBundle: ProofBundle = { ...bundle, projectId };
    const existing = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(eq(runs.id, bundle.runId))
      .get();

    const payload = {
      projectId,
      branch: bundle.git.branch,
      commitSha: bundle.git.commitSha,
      status: bundle.overallVerdict === "ENV_ERROR" ? "failed" : "completed",
      overallVerdict: bundle.overallVerdict,
      durationMs: Math.round(bundle.metrics.durationMs),
      costUsd: bundle.metrics.tokens.totalUsd,
      bundleJson: JSON.stringify(normalizedBundle),
    };

    if (existing) {
      this.db.update(runs).set(payload).where(eq(runs.id, bundle.runId)).run();
    } else {
      this.db
        .insert(runs)
        .values({
          id: bundle.runId,
          ...payload,
          createdAt: bundle.createdAt,
        })
        .run();
    }
  }

  markRunFailed(runId: string, bundle?: ProofBundle): void {
    if (bundle) {
      this.saveCompletedRun({
        ...bundle,
        overallVerdict: "ENV_ERROR",
      });
      return;
    }
    this.db
      .update(runs)
      .set({ status: "failed", overallVerdict: "ENV_ERROR" })
      .where(eq(runs.id, runId))
      .run();
  }

  getRunBundle(runId: string): ProofBundle | undefined {
    const row = this.db
      .select({ bundleJson: runs.bundleJson, projectId: runs.projectId })
      .from(runs)
      .where(eq(runs.id, runId))
      .get();
    if (!row) return undefined;
    const parsed = JSON.parse(row.bundleJson) as ProofBundle;
    return {
      ...parsed,
      projectId: parsed.projectId ?? row.projectId ?? DEFAULT_PROJECT_ID,
    };
  }

  getLatestRunBundle(branch?: string, projectId?: string): ProofBundle | undefined {
    const conditions = [];
    if (branch) conditions.push(eq(runs.branch, branch));
    if (projectId) conditions.push(eq(runs.projectId, projectId));

    const row =
      conditions.length > 0
        ? this.db
            .select({ bundleJson: runs.bundleJson, projectId: runs.projectId })
            .from(runs)
            .where(conditions.length === 1 ? conditions[0]! : and(...conditions))
            .orderBy(desc(runs.createdAt))
            .limit(1)
            .get()
        : this.db
            .select({ bundleJson: runs.bundleJson, projectId: runs.projectId })
            .from(runs)
            .orderBy(desc(runs.createdAt))
            .limit(1)
            .get();

    if (!row) return undefined;
    const parsed = JSON.parse(row.bundleJson) as ProofBundle;
    return {
      ...parsed,
      projectId: parsed.projectId ?? row.projectId ?? DEFAULT_PROJECT_ID,
    };
  }

  listRuns(branch?: string, limit = 50, projectId?: string): RunSummaryRecord[] {
    const conditions = [];
    if (branch) conditions.push(eq(runs.branch, branch));
    if (projectId) conditions.push(eq(runs.projectId, projectId));

    const baseSelect = this.db
      .select({
        id: runs.id,
        projectId: runs.projectId,
        branch: runs.branch,
        commitSha: runs.commitSha,
        status: runs.status,
        overallVerdict: runs.overallVerdict,
        durationMs: runs.durationMs,
        costUsd: runs.costUsd,
        createdAt: runs.createdAt,
      })
      .from(runs);

    if (conditions.length > 0) {
      return baseSelect
        .where(conditions.length === 1 ? conditions[0]! : and(...conditions))
        .orderBy(desc(runs.createdAt))
        .limit(limit)
        .all();
    }

    return baseSelect.orderBy(desc(runs.createdAt)).limit(limit).all();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Baselines
  // ───────────────────────────────────────────────────────────────────────────

  getBaseline(
    route: string,
    viewportKey: string,
    projectId: string = DEFAULT_PROJECT_ID
  ): VisualBaselineRecord | undefined {
    return this.db
      .select()
      .from(visualBaselines)
      .where(
        and(
          eq(visualBaselines.projectId, projectId),
          eq(visualBaselines.route, route),
          eq(visualBaselines.viewportKey, viewportKey)
        )
      )
      .get();
  }

  listBaselines(projectId?: string): VisualBaselineRecord[] {
    if (projectId) {
      return this.db
        .select()
        .from(visualBaselines)
        .where(eq(visualBaselines.projectId, projectId))
        .orderBy(desc(visualBaselines.updatedAt))
        .all();
    }
    return this.db
      .select()
      .from(visualBaselines)
      .orderBy(desc(visualBaselines.updatedAt))
      .all();
  }

  deleteBaseline(id: string): boolean {
    const existing = this.db
      .select()
      .from(visualBaselines)
      .where(eq(visualBaselines.id, id))
      .get();
    if (!existing) return false;
    const res = this.db
      .delete(visualBaselines)
      .where(eq(visualBaselines.id, id))
      .run();
    const abs = path.resolve(this.stateDir, existing.imagePath);
    if (abs.startsWith(path.resolve(this.stateDir) + path.sep) && fs.existsSync(abs)) {
      try {
        fs.unlinkSync(abs);
      } catch {
        // ignore fs cleanup errors
      }
    }
    return res.changes > 0;
  }

  upsertBaseline(params: {
    projectId?: string;
    route: string;
    viewportKey: string;
    sourceImageAbsPath: string;
    approvedFromRunId: string;
  }): VisualBaselineRecord {
    const projectId = params.projectId ?? DEFAULT_PROJECT_ID;
    const baselinesDir = path.join(this.stateDir, "baselines");
    fs.mkdirSync(baselinesDir, { recursive: true });
    const filePrefix =
      projectId === DEFAULT_PROJECT_ID ? "" : `${sanitizeRouteKey(projectId)}__`;
    const fileName = `${filePrefix}${sanitizeRouteKey(params.route)}_${params.viewportKey}.png`;
    const destAbsPath = path.join(baselinesDir, fileName);
    if (path.resolve(params.sourceImageAbsPath) !== path.resolve(destAbsPath)) {
      fs.copyFileSync(params.sourceImageAbsPath, destAbsPath);
    }

    const relPath = path.relative(this.stateDir, destAbsPath).replace(/\\/g, "/");
    const imageHash = sha256File(destAbsPath);
    const updatedAt = new Date().toISOString();
    const id = `${projectId}:${sanitizeRouteKey(params.route)}:${params.viewportKey}`;

    const existing = this.getBaseline(params.route, params.viewportKey, projectId);
    if (existing) {
      this.db
        .update(visualBaselines)
        .set({
          imagePath: relPath,
          imageHash,
          approvedFromRunId: params.approvedFromRunId,
          updatedAt,
        })
        .where(eq(visualBaselines.id, existing.id))
        .run();
      return {
        ...existing,
        imagePath: relPath,
        imageHash,
        approvedFromRunId: params.approvedFromRunId,
        updatedAt,
      };
    }

    const record: VisualBaselineRecord = {
      id,
      projectId,
      route: params.route,
      viewportKey: params.viewportKey,
      imagePath: relPath,
      imageHash,
      approvedFromRunId: params.approvedFromRunId,
      updatedAt,
    };
    this.db.insert(visualBaselines).values(record).run();
    return record;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Ignore Regions
  // ───────────────────────────────────────────────────────────────────────────

  listIgnoreRegions(
    route?: string,
    viewportKey?: string,
    projectId?: string
  ): IgnoreRegionRecord[] {
    const conditions = [];
    if (projectId) conditions.push(eq(ignoreRegions.projectId, projectId));
    if (route) conditions.push(eq(ignoreRegions.route, route));
    if (viewportKey) conditions.push(eq(ignoreRegions.viewportKey, viewportKey));

    if (conditions.length > 0) {
      return this.db
        .select()
        .from(ignoreRegions)
        .where(conditions.length === 1 ? conditions[0]! : and(...conditions))
        .orderBy(desc(ignoreRegions.createdAt))
        .all();
    }
    return this.db
      .select()
      .from(ignoreRegions)
      .orderBy(desc(ignoreRegions.createdAt))
      .all();
  }

  addIgnoreRegion(params: {
    projectId?: string;
    route: string;
    viewportKey: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    label: string;
  }): IgnoreRegionRecord {
    const projectId = params.projectId ?? DEFAULT_PROJECT_ID;
    const record: IgnoreRegionRecord = {
      id: `ign_${crypto.randomUUID().slice(0, 8)}`,
      projectId,
      route: params.route,
      viewportKey: params.viewportKey,
      x1: Math.max(0, Math.round(Math.min(params.x1, params.x2))),
      y1: Math.max(0, Math.round(Math.min(params.y1, params.y2))),
      x2: Math.max(1, Math.round(Math.max(params.x1, params.x2))),
      y2: Math.max(1, Math.round(Math.max(params.y1, params.y2))),
      label: params.label.trim() || "Dynamic region",
      createdAt: new Date().toISOString(),
    };
    this.db.insert(ignoreRegions).values(record).run();
    return record;
  }

  deleteIgnoreRegion(id: string): boolean {
    const res = this.db.delete(ignoreRegions).where(eq(ignoreRegions.id, id)).run();
    return res.changes > 0;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // HITL Decisions & Memories
  // ───────────────────────────────────────────────────────────────────────────

  getRecentRouteMemories(
    route: string,
    limit = 5,
    projectId: string = DEFAULT_PROJECT_ID
  ): HitlDecisionRecord[] {
    return this.db
      .select()
      .from(hitlDecisions)
      .where(
        and(
          eq(hitlDecisions.projectId, projectId),
          eq(hitlDecisions.route, route)
        )
      )
      .orderBy(desc(hitlDecisions.createdAt))
      .limit(limit)
      .all();
  }

  listHitlDecisions(route?: string, projectId?: string): HitlDecisionRecord[] {
    const conditions = [];
    if (projectId) conditions.push(eq(hitlDecisions.projectId, projectId));
    if (route) conditions.push(eq(hitlDecisions.route, route));
    if (conditions.length > 0) {
      return this.db
        .select()
        .from(hitlDecisions)
        .where(conditions.length === 1 ? conditions[0]! : and(...conditions))
        .orderBy(desc(hitlDecisions.createdAt))
        .all();
    }
    return this.db
      .select()
      .from(hitlDecisions)
      .orderBy(desc(hitlDecisions.createdAt))
      .all();
  }

  deleteHitlDecision(id: string): boolean {
    const res = this.db
      .delete(hitlDecisions)
      .where(eq(hitlDecisions.id, id))
      .run();
    return res.changes > 0;
  }

  applyHitlDecision(params: {
    runId: string;
    route: string;
    decision: HitlDecisionType;
    reason?: string;
    viewportKey?: string;
    ignoreBox?: { x1: number; y1: number; x2: number; y2: number; label?: string };
  }): {
    bundle: ProofBundle;
    decisionRecord: HitlDecisionRecord;
    baselineUpdated?: VisualBaselineRecord;
    ignoreRegionAdded?: IgnoreRegionRecord;
  } {
    const bundle = this.getRunBundle(params.runId);
    if (!bundle) {
      throw new Error(`Run not found: ${params.runId}`);
    }

    const projectId = bundle.projectId ?? DEFAULT_PROJECT_ID;
    const diffItem = bundle.visualDiffs.find((d) => d.route === params.route);
    if (!diffItem) {
      throw new Error(`Route ${params.route} not found in run ${params.runId}`);
    }

    const viewportKey =
      params.viewportKey ??
      (bundle.viewport
        ? `${bundle.viewport.width}x${bundle.viewport.height}`
        : "1280x800");

    let baselineUpdated: VisualBaselineRecord | undefined;
    let ignoreRegionAdded: IgnoreRegionRecord | undefined;

    if (params.decision === "approved_baseline") {
      const currentAbs = path.join(this.stateDir, diffItem.currentAsset);
      if (!fs.existsSync(currentAbs)) {
        throw new Error(`Current screenshot asset missing: ${currentAbs}`);
      }
      baselineUpdated = this.upsertBaseline({
        projectId,
        route: params.route,
        viewportKey,
        sourceImageAbsPath: currentAbs,
        approvedFromRunId: params.runId,
      });
    } else if (params.decision === "ignored_noise") {
      const box =
        params.ignoreBox ??
        (diffItem.boundingBoxes[0]
          ? {
              x1: diffItem.boundingBoxes[0].x,
              y1: diffItem.boundingBoxes[0].y,
              x2: diffItem.boundingBoxes[0].x + diffItem.boundingBoxes[0].width,
              y2: diffItem.boundingBoxes[0].y + diffItem.boundingBoxes[0].height,
              label: params.reason || `Noise on ${params.route}`,
            }
          : undefined);
      if (box) {
        ignoreRegionAdded = this.addIgnoreRegion({
          projectId,
          route: params.route,
          viewportKey,
          x1: box.x1,
          y1: box.y1,
          x2: box.x2,
          y2: box.y2,
          label: box.label || `Ignored noise`,
        });
      }
    }

    const fingerprint = diffItem.suspectedCause ?? diffItem.aiSummary.slice(0, 120);
    const decisionRecord: HitlDecisionRecord = {
      id: `hitl_${crypto.randomUUID().slice(0, 8)}`,
      projectId,
      runId: params.runId,
      route: params.route,
      decision: params.decision,
      reason: params.reason ?? null,
      patternFingerprint: fingerprint,
      createdAt: new Date().toISOString(),
    };
    this.db.insert(hitlDecisions).values(decisionRecord).run();

    const updatedBundle = recomputeVerdictAfterHitl({
      ...bundle,
      projectId,
      visualDiffs: bundle.visualDiffs.map((item) =>
        item.route === params.route
          ? {
              ...item,
              hitlStatus: params.decision,
              ...(baselineUpdated ? { baselineAsset: baselineUpdated.imagePath } : {}),
              ...(ignoreRegionAdded
                ? {
                    ignoreRegionsApplied: [
                      ...(item.ignoreRegionsApplied ?? []),
                      {
                        id: ignoreRegionAdded.id,
                        x1: ignoreRegionAdded.x1,
                        y1: ignoreRegionAdded.y1,
                        x2: ignoreRegionAdded.x2,
                        y2: ignoreRegionAdded.y2,
                        label: ignoreRegionAdded.label,
                      },
                    ],
                  }
                : {}),
            }
          : item
      ),
    });

    this.saveCompletedRun(updatedBundle);

    const bundleFile = path.join(this.stateDir, "runs", params.runId, "proof-bundle.json");
    if (fs.existsSync(path.dirname(bundleFile))) {
      fs.writeFileSync(bundleFile, JSON.stringify(updatedBundle, null, 2) + "\n", "utf8");
    }

    return {
      bundle: updatedBundle,
      decisionRecord,
      baselineUpdated,
      ignoreRegionAdded,
    };
  }
}
