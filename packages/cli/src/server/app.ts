import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  DEFAULT_PROJECT_ID,
  exportSingleFileHtmlReport,
  generateRunId,
  getStateDir,
  getViewportKey,
  initializeUIGuardRuntime,
  loadUIGuardConfig,
  openUIGuardDatabase,
  PipelineEventBus,
  probeTargetUrl,
  UIGuardRepository,
  VerificationPipeline,
  type CreateProjectInput,
  type HitlDecisionType,
  type PipelineEvent,
  type UpdateProjectInput,
} from "@uiguard/core";

const require = createRequire(import.meta.url);

export interface WorkbenchServerOptions {
  projectRoot?: string;
  port?: number;
  host?: string;
  eventBus?: PipelineEventBus;
  webDistDir?: string;
}

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
};

const ALLOWED_ASSET_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".json",
  ".ts",
  ".log",
]);

export function resolveWebDistDir(explicitDir?: string): string | undefined {
  if (explicitDir && fs.existsSync(explicitDir)) {
    return explicitDir;
  }
  const candidates: string[] = [];
  try {
    const cliPkgDir = path.dirname(require.resolve("../../package.json"));
    candidates.push(path.resolve(cliPkgDir, "../web/dist"));
  } catch {
    // ignore
  }
  candidates.push(
    path.resolve(process.cwd(), "packages/web/dist"),
    path.resolve(process.cwd(), "../web/dist"),
    path.resolve(process.cwd(), "../../packages/web/dist")
  );
  return candidates.find((c) => fs.existsSync(path.join(c, "index.html")));
}

export function resolveSafeAssetPath(
  stateDir: string,
  requestedSubPath: string
): string | null {
  if (!requestedSubPath || requestedSubPath.includes("\0")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestedSubPath);
  } catch {
    return null;
  }
  if (decoded.includes("\\") || decoded.startsWith("/")) return null;
  const segments = decoded.split("/");
  if (segments.some((seg) => seg === ".." || seg === ".")) return null;

  const stateRoot = path.resolve(stateDir);
  const candidate = path.resolve(stateRoot, decoded);
  if (!candidate.startsWith(stateRoot + path.sep)) return null;

  const ext = path.extname(candidate).toLowerCase();
  if (!ALLOWED_ASSET_EXTS.has(ext)) return null;
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return null;

  const realRoot = fs.realpathSync(stateRoot);
  const realCandidate = fs.realpathSync(candidate);
  if (!realCandidate.startsWith(realRoot + path.sep)) return null;

  return realCandidate;
}

export function createWorkbenchApp(options: WorkbenchServerOptions = {}) {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  initializeUIGuardRuntime(projectRoot);
  const stateDir = getStateDir(projectRoot);
  const bus = options.eventBus ?? new PipelineEventBus();
  const webDistDir = resolveWebDistDir(options.webDistDir);

  let defaultProjectSeeded = false;
  const runEventBuffer = new Map<string, PipelineEvent[]>();
  const activeRunIds = new Set<string>();

  bus.onEvent((evt) => {
    const list = runEventBuffer.get(evt.runId) ?? [];
    if (evt.type === "live_frame") {
      // Keep at most the latest 12 live_frame events in buffer so replay stays fast
      // without evicting stage/agent/route events.
      const frameIndices: number[] = [];
      for (let i = 0; i < list.length; i++) {
        if (list[i]?.type === "live_frame") frameIndices.push(i);
      }
      if (frameIndices.length >= 12) {
        list.splice(frameIndices[0]!, 1);
      }
    }
    list.push(evt);
    if (list.length > 260) list.shift();
    runEventBuffer.set(evt.runId, list);

    if (evt.type === "run_started") {
      activeRunIds.add(evt.runId);
    } else if (evt.type === "run_completed" || evt.type === "run_failed") {
      activeRunIds.delete(evt.runId);
    }
  });

  const withRepo = <T>(fn: (repo: UIGuardRepository) => T): T => {
    const handle = openUIGuardDatabase(stateDir);
    try {
      const repo = new UIGuardRepository(handle.db, stateDir);
      return fn(repo);
    } finally {
      handle.close();
    }
  };

  const ensureDefaultProjectSeeded = async () => {
    if (defaultProjectSeeded) return;
    defaultProjectSeeded = true;
    const existingCount = withRepo((repo) => repo.listProjects().length);
    const hasLegacyRunsOrConfig =
      fs.existsSync(path.join(projectRoot, ".uiguard.json")) ||
      withRepo((repo) => repo.listRuns(undefined, 1).length > 0);
    if (existingCount === 0 && hasLegacyRunsOrConfig) {
      const cfg = await loadUIGuardConfig(projectRoot);
      withRepo((repo) => repo.ensureDefaultProject(projectRoot, cfg));
    }
  };

  const app = new Hono();

  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      service: "uiguard-workbench",
      projectRoot,
      stateDir,
      hasWebBundle: Boolean(webDistDir),
    });
  });

  app.get("/api/system/status", async (c) => {
    await ensureDefaultProjectSeeded();
    const cfg = await loadUIGuardConfig(projectRoot);
    const summary = withRepo((repo) => {
      const projs = repo.listProjectsWithStats();
      const totalRuns = projs.reduce((sum, p) => sum + p.stats.runCount, 0);
      const totalPassed = projs.reduce((sum, p) => sum + p.stats.passedCount, 0);
      const totalCostUsd = Number(
        projs.reduce((sum, p) => sum + p.stats.totalCostUsd, 0).toFixed(6)
      );
      return {
        projectCount: projs.length,
        totalRuns,
        totalPassed,
        overallPassRate:
          totalRuns > 0 ? Math.round((totalPassed / totalRuns) * 100) : 0,
        totalCostUsd,
      };
    });

    let cliEntry = path.join(projectRoot, "packages/cli/dist/index.js");
    try {
      const cliPkgDir = path.dirname(require.resolve("../../package.json"));
      cliEntry = path.join(cliPkgDir, "dist/index.js");
    } catch {
      // keep fallback
    }

    return c.json({
      ok: true,
      projectRoot,
      stateDir,
      apiKeys: {
        openai: Boolean(process.env.OPENAI_API_KEY),
        anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
        google: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      },
      defaultModels: cfg.models,
      mcpSnippet: {
        mcpServers: {
          uiguard: {
            command: "node",
            args: [cliEntry, "mcp"],
          },
        },
      },
      summary,
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Projects API (Multi-Project + Black-Box URL)
  // ───────────────────────────────────────────────────────────────────────────

  app.get("/api/projects", async (c) => {
    await ensureDefaultProjectSeeded();
    const list = withRepo((repo) => repo.listProjectsWithStats());
    return c.json({ projects: list });
  });

  app.post("/api/projects/probe", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      targetUrl?: string;
      headers?: Record<string, string>;
    };
    if (!body.targetUrl?.trim()) {
      return c.json({ error: "targetUrl is required" }, 400);
    }
    const probe = await probeTargetUrl(body.targetUrl.trim(), {
      headers: body.headers,
    });
    return c.json({ ok: true, probe });
  });

  app.post("/api/projects", async (c) => {
    await ensureDefaultProjectSeeded();
    const body = (await c.req.json().catch(() => ({}))) as Partial<CreateProjectInput>;

    if (!body.name?.trim() || !body.targetUrl?.trim()) {
      return c.json({ error: "name and targetUrl are required" }, 400);
    }

    try {
      new URL(body.targetUrl.trim());
    } catch {
      return c.json({ error: "targetUrl must be a valid http(s) URL" }, 400);
    }

    const mode = body.mode === "url_only" ? "url_only" : "repo";
    const created = withRepo((repo) =>
      repo.createProject({
        name: body.name!.trim(),
        description: body.description,
        mode,
        targetUrl: body.targetUrl!.trim(),
        repoPath: mode === "repo" ? body.repoPath || projectRoot : undefined,
        sourceDir: mode === "repo" ? body.sourceDir : undefined,
        baseRef: body.baseRef ?? "main",
        routes: body.routes && body.routes.length > 0 ? body.routes : ["/"],
        viewport: body.viewport ?? { width: 1280, height: 800 },
        bombadilEnabled: body.bombadilEnabled ?? true,
        bombadilTimeLimit: body.bombadilTimeLimit ?? "20s",
        auth: body.auth,
        models: body.models,
      })
    );

    return c.json({ ok: true, project: created }, 201);
  });

  app.get("/api/projects/:projectId", async (c) => {
    await ensureDefaultProjectSeeded();
    const projectId = c.req.param("projectId");
    const project = withRepo((repo) =>
      repo.listProjectsWithStats().find((p) => p.id === projectId)
    );
    if (!project) {
      return c.json({ error: `Project ${projectId} not found` }, 404);
    }
    return c.json({ project });
  });

  app.patch("/api/projects/:projectId", async (c) => {
    await ensureDefaultProjectSeeded();
    const projectId = c.req.param("projectId");
    const body = (await c.req.json().catch(() => ({}))) as UpdateProjectInput;
    if (body.targetUrl !== undefined) {
      try {
        new URL(body.targetUrl.trim());
      } catch {
        return c.json({ error: "targetUrl must be a valid http(s) URL" }, 400);
      }
    }
    const updated = withRepo((repo) => repo.updateProject(projectId, body));
    if (!updated) {
      return c.json({ error: `Project ${projectId} not found` }, 404);
    }
    return c.json({ ok: true, project: updated });
  });

  app.delete("/api/projects/:projectId", async (c) => {
    await ensureDefaultProjectSeeded();
    const projectId = c.req.param("projectId");
    const deleted = withRepo((repo) => repo.deleteProject(projectId));
    if (!deleted) {
      return c.json({ error: `Project ${projectId} not found` }, 404);
    }
    return c.json({ ok: true });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Baselines & HITL Memories Management
  // ───────────────────────────────────────────────────────────────────────────

  app.get("/api/projects/:projectId/baselines", async (c) => {
    await ensureDefaultProjectSeeded();
    const projectId = c.req.param("projectId");
    const baselines = withRepo((repo) => repo.listBaselines(projectId));
    return c.json({ baselines });
  });

  app.delete("/api/baselines/:id", (c) => {
    const id = decodeURIComponent(c.req.param("id"));
    const deleted = withRepo((repo) => repo.deleteBaseline(id));
    if (!deleted) return c.json({ error: "Baseline not found" }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/projects/:projectId/hitl-memories", async (c) => {
    await ensureDefaultProjectSeeded();
    const projectId = c.req.param("projectId");
    const decisions = withRepo((repo) => repo.listHitlDecisions(undefined, projectId));
    return c.json({ decisions });
  });

  app.delete("/api/hitl-memories/:id", (c) => {
    const id = c.req.param("id");
    const deleted = withRepo((repo) => repo.deleteHitlDecision(id));
    if (!deleted) return c.json({ error: "HITL memory not found" }, 404);
    return c.json({ ok: true });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Runs & Live SSE Streaming
  // ───────────────────────────────────────────────────────────────────────────

  app.get("/api/runs", async (c) => {
    await ensureDefaultProjectSeeded();
    const branch = c.req.query("branch") || undefined;
    const projectId = c.req.query("projectId") || undefined;
    const runs = withRepo((repo) => repo.listRuns(branch, 50, projectId));
    return c.json({ runs });
  });

  app.get("/api/runs/:id", async (c) => {
    await ensureDefaultProjectSeeded();
    const runId = c.req.param("id");
    const result = withRepo((repo) => {
      const bundle = repo.getRunBundle(runId);
      const summary = repo.listRuns(undefined, 200).find((r) => r.id === runId);
      return bundle ? { bundle, status: summary?.status ?? "completed" } : null;
    });
    if (!result) {
      return c.json({ error: `Run ${runId} not found` }, 404);
    }
    return c.json({
      runId,
      status: activeRunIds.has(runId) ? "running" : result.status,
      bundle: result.bundle,
    });
  });

  app.get("/api/runs/:id/stream", (c) => {
    const runId = c.req.param("id");
    return streamSSE(c, async (stream) => {
      const buffered = runEventBuffer.get(runId) ?? [];
      for (const evt of buffered) {
        await stream.writeSSE({
          event: "pipeline",
          data: JSON.stringify(evt),
        });
      }

      if (!activeRunIds.has(runId)) {
        const existing = withRepo((repo) => repo.getRunBundle(runId));
        if (
          existing &&
          !buffered.some((e) => e.type === "run_completed" || e.type === "run_failed")
        ) {
          await stream.writeSSE({
            event: "pipeline",
            data: JSON.stringify({
              type: "run_completed",
              runId,
              timestamp: new Date().toISOString(),
              overallVerdict: existing.overallVerdict,
              bundle: existing,
            } satisfies PipelineEvent),
          });
          return;
        }
        if (
          buffered.some((e) => e.type === "run_completed" || e.type === "run_failed")
        ) {
          return;
        }
      }

      await new Promise<void>((resolve) => {
        const cleanup = () => {
          off();
          clearInterval(ping);
          resolve();
        };

        const off = bus.onRunEvent(runId, async (evt) => {
          try {
            await stream.writeSSE({
              event: "pipeline",
              data: JSON.stringify(evt),
            });
            if (evt.type === "run_completed" || evt.type === "run_failed") {
              cleanup();
            }
          } catch {
            cleanup();
          }
        });

        const ping = setInterval(() => {
          stream.writeSSE({ event: "ping", data: "keepalive" }).catch(() => {
            cleanup();
          });
        }, 10_000);

        stream.onAbort(() => {
          cleanup();
        });
      });
    });
  });

  app.post("/api/runs", async (c) => {
    await ensureDefaultProjectSeeded();
    const body = (await c.req.json().catch(() => ({}))) as {
      projectId?: string;
      targetUrl?: string;
      routes?: string[];
      expectedRoutes?: string[];
      intent?: string;
      mode?: "quick" | "full";
      scenario?: string;
      skipBombadil?: boolean;
      headed?: boolean;
    };

    const projectId = body.projectId || DEFAULT_PROJECT_ID;
    if (body.projectId) {
      const exists = withRepo((repo) => Boolean(repo.getProject(body.projectId!)));
      if (!exists) {
        return c.json({ error: `Project ${body.projectId} not found` }, 404);
      }
    }

    const runId = generateRunId();
    activeRunIds.add(runId);
    const pipeline = new VerificationPipeline(bus);

    void pipeline
      .run({
        projectRoot,
        projectId,
        runId,
        targetUrlOverride: body.targetUrl,
        routesOverride: body.routes,
        expectedRoutesOverride: body.expectedRoutes,
        intentOverride: body.intent,
        mode: body.mode,
        skipBombadil: body.skipBombadil,
        headed: Boolean(body.headed),
        extraQuery: body.scenario ? { scenario: body.scenario } : undefined,
        eventBus: bus,
      })
      .catch((err) => {
        console.error(`[uiguard-server] Run ${runId} failed:`, err);
      });

    return c.json({ ok: true, runId, projectId, status: "running" }, 202);
  });

  app.post("/api/runs/:id/decisions", async (c) => {
    const runId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      route?: string;
      decision?: HitlDecisionType;
      reason?: string;
      ignoreBox?: { x1: number; y1: number; x2: number; y2: number; label?: string };
    };

    if (
      !body.route ||
      (body.decision !== "approved_baseline" &&
        body.decision !== "confirmed_bug" &&
        body.decision !== "ignored_noise")
    ) {
      return c.json(
        {
          error:
            "Request body must include valid `route` and `decision` (approved_baseline | confirmed_bug | ignored_noise).",
        },
        400
      );
    }

    try {
      const result = withRepo((repo) =>
        repo.applyHitlDecision({
          runId,
          route: body.route!,
          decision: body.decision!,
          reason: body.reason,
          ignoreBox: body.ignoreBox,
        })
      );
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        404
      );
    }
  });

  app.get("/api/routes/ignore-regions", (c) => {
    const route = c.req.query("route") || undefined;
    const viewportKey = c.req.query("viewportKey") || undefined;
    const projectId = c.req.query("projectId") || undefined;
    const regions = withRepo((repo) =>
      repo.listIgnoreRegions(route, viewportKey, projectId)
    );
    return c.json({ regions });
  });

  app.post("/api/routes/ignore-regions", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectId?: string;
      route?: string;
      viewportKey?: string;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      label?: string;
    };

    if (
      !body.route ||
      typeof body.x1 !== "number" ||
      typeof body.y1 !== "number" ||
      typeof body.x2 !== "number" ||
      typeof body.y2 !== "number"
    ) {
      return c.json(
        { error: "route, x1, y1, x2, y2 are required numeric/string fields." },
        400
      );
    }

    const cfg = await loadUIGuardConfig(projectRoot);
    const viewportKey = body.viewportKey ?? getViewportKey(cfg.viewport);
    const region = withRepo((repo) =>
      repo.addIgnoreRegion({
        projectId: body.projectId ?? DEFAULT_PROJECT_ID,
        route: body.route!,
        viewportKey,
        x1: body.x1!,
        y1: body.y1!,
        x2: body.x2!,
        y2: body.y2!,
        label: body.label ?? "Dynamic region",
      })
    );
    return c.json({ ok: true, region }, 201);
  });

  app.delete("/api/routes/ignore-regions/:id", (c) => {
    const id = c.req.param("id");
    const deleted = withRepo((repo) => repo.deleteIgnoreRegion(id));
    if (!deleted) return c.json({ error: "Ignore region not found" }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/runs/:id/export", async (c) => {
    const runId = c.req.param("id");
    const bundle = withRepo((repo) => repo.getRunBundle(runId));
    if (!bundle) {
      return c.json({ error: `Run ${runId} not found` }, 404);
    }

    try {
      const exported = await exportSingleFileHtmlReport({
        stateDir,
        bundle,
      });
      return c.json({
        ok: true,
        outPath: exported.outPath,
        sizeBytes: exported.sizeBytes,
        downloadUrl: `/api/runs/${encodeURIComponent(runId)}/export/download`,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  });

  app.get("/api/runs/:id/export/download", async (c) => {
    const runId = c.req.param("id");
    const reportPath = path.join(stateDir, "reports", `uiguard-${runId}.html`);
    if (!fs.existsSync(reportPath)) {
      const bundle = withRepo((repo) => repo.getRunBundle(runId));
      if (!bundle) return c.json({ error: `Run ${runId} not found` }, 404);
      await exportSingleFileHtmlReport({ stateDir, bundle, outPath: reportPath });
    }
    const html = await fsp.readFile(reportPath, "utf8");
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="uiguard-${runId}.html"`,
      },
    });
  });

  app.get("/api/assets/*", async (c) => {
    const prefix = "/api/assets/";
    const rawReqPath = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length)
      : "";
    const safeAbs = resolveSafeAssetPath(stateDir, rawReqPath);
    if (!safeAbs) {
      return c.json({ error: "Asset not found or forbidden" }, 404);
    }
    const ext = path.extname(safeAbs).toLowerCase();
    const contentType = MIME_MAP[ext] ?? "application/octet-stream";
    const buf = await fsp.readFile(safeAbs);
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
      },
    });
  });

  // Static hosting for built packages/web SPA
  app.get("*", async (c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: "API endpoint not found" }, 404);
    }
    if (c.req.path.includes("..") || c.req.path.includes("%2e")) {
      return c.json({ error: "Forbidden path" }, 404);
    }
    if (!webDistDir) {
      return c.text(
        "UIGuard Web workbench build not found. Run `pnpm --filter @uiguard/web build` first.",
        503
      );
    }

    const reqRel = c.req.path === "/" ? "index.html" : c.req.path.replace(/^\/+/, "");
    const resolvedRoot = path.resolve(webDistDir);
    const candidate = path.resolve(resolvedRoot, reqRel);
    const isSafe =
      candidate.startsWith(resolvedRoot + path.sep) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile();

    const fileToServe = isSafe ? candidate : path.join(resolvedRoot, "index.html");
    const ext = path.extname(fileToServe).toLowerCase();
    const contentType = MIME_MAP[ext] ?? "application/octet-stream";
    const data = await fsp.readFile(fileToServe);
    return new Response(data, {
      status: 200,
      headers: { "Content-Type": contentType },
    });
  });

  return { app, bus, stateDir, projectRoot };
}

export async function startWorkbenchServer(options: WorkbenchServerOptions = {}) {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4173;
  const { app, bus, stateDir, projectRoot } = createWorkbenchApp(options);

  const server = serve({
    fetch: app.fetch,
    hostname: host,
    port,
  });

  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const addr = server.address();
  const actualPort =
    typeof addr === "object" && addr ? addr.port : port;
  const url = `http://${host}:${actualPort}`;

  return {
    server,
    app,
    bus,
    stateDir,
    projectRoot,
    port: actualPort,
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
