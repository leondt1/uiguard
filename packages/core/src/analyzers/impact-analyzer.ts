import fs from "node:fs";
import path from "node:path";
import { cruise, type ICruiseResult } from "dependency-cruiser";
import { simpleGit } from "simple-git";
import type { ResolvedUIGuardConfig } from "../schema/config.js";

export interface GitChangeContext {
  isGitRepo: boolean;
  branch: string;
  baseRef: string;
  commitSha: string;
  changedFiles: string[];
  diffExcerpt: string;
  intentSummary: string;
}

export interface VerificationPlan {
  git: GitChangeContext;
  globalImpact: boolean;
  expectedChangeRoutes: string[];
  regressionGuardRoutes: string[];
  routeZoneMap: Record<string, "expected" | "regression_guard">;
  targetInvariants: string[];
  dependencyModuleCount: number;
  impactedFiles: string[];
}

export interface ImpactAnalysisOptions {
  routes?: string[];
  expectedRoutesOverride?: string[];
  changedFilesOverride?: string[];
  intentOverride?: string;
  baseRefOverride?: string;
  urlOnly?: boolean;
}

function normalizeRelPath(projectRoot: string, filePath: string): string {
  const abs = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(projectRoot, filePath);
  return path.relative(projectRoot, abs).replace(/\\/g, "/");
}

function detectSourceDir(projectRoot: string, configured?: string): string | undefined {
  const candidates = configured
    ? [configured]
    : ["src", "app", "examples/target-app/src", "packages/web/src"];
  for (const rel of candidates) {
    const abs = path.resolve(projectRoot, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      return abs;
    }
  }
  return undefined;
}

function isGlobalStyleOrLayoutFile(
  filePath: string,
  patterns: string[]
): boolean {
  const lower = filePath.toLowerCase();
  const base = path.basename(lower);
  if (lower.endsWith(".css") || lower.endsWith(".scss") || lower.endsWith(".less")) {
    return true;
  }
  return patterns.some((pat) => {
    const p = pat.toLowerCase();
    return base === p || base.includes(p) || lower.includes(p);
  });
}

function routeMatchesFile(
  route: string,
  filePath: string,
  routeMap: Record<string, string[]>
): boolean {
  const mapped = routeMap[route];
  if (mapped && mapped.length > 0) {
    return mapped.some((pattern) =>
      filePath.toLowerCase().includes(pattern.toLowerCase())
    );
  }

  const clean = route.split("?")[0]?.replace(/^\/+|\/+$/g, "").toLowerCase() ?? "";
  const lowerFile = filePath.toLowerCase();
  const baseName = path.basename(lowerFile, path.extname(lowerFile));

  if (!clean) {
    return (
      baseName === "home" ||
      baseName === "index" ||
      baseName === "landing" ||
      lowerFile.includes("/home/")
    );
  }

  const segments = clean.split("/").filter(Boolean);
  return segments.some(
    (seg) =>
      baseName === seg ||
      baseName.includes(seg) ||
      lowerFile.includes(`/${seg}/`) ||
      lowerFile.includes(`/${seg}.`)
  );
}

async function analyzeGitChanges(
  projectRoot: string,
  baseRef: string,
  options: ImpactAnalysisOptions
): Promise<GitChangeContext> {
  if (options.changedFilesOverride && options.changedFilesOverride.length > 0) {
    return {
      isGitRepo: false,
      branch: "workspace",
      baseRef,
      commitSha: "working-tree",
      changedFiles: options.changedFilesOverride,
      diffExcerpt: "",
      intentSummary:
        options.intentOverride ??
        `Changed files: ${options.changedFilesOverride.join(", ")}`,
    };
  }

  const git = simpleGit({ baseDir: projectRoot });
  let isRepo = false;
  try {
    isRepo = await git.checkIsRepo();
  } catch {
    isRepo = false;
  }

  if (!isRepo) {
    return {
      isGitRepo: false,
      branch: "workspace",
      baseRef,
      commitSha: "working-tree",
      changedFiles: [],
      diffExcerpt: "",
      intentSummary:
        options.intentOverride ??
        "Workspace verification (non-git directory; checking all configured routes for regressions).",
    };
  }

  let branch = "HEAD";
  let commitSha = "working-tree";
  try {
    branch = (await git.revparse(["--abbrev-ref", "HEAD"])).trim() || "HEAD";
  } catch {
    branch = "HEAD";
  }
  try {
    commitSha = (await git.revparse(["--short", "HEAD"])).trim() || "HEAD";
  } catch {
    commitSha = "unborn";
  }

  const changedSet = new Set<string>();
  const diffParts: string[] = [];
  const commitMessages: string[] = [];

  // Check if baseRef resolves
  let resolvedBase: string | undefined;
  for (const candidate of [baseRef, `origin/${baseRef}`, "HEAD~1"]) {
    try {
      await git.revparse(["--verify", candidate]);
      resolvedBase = candidate;
      break;
    } catch {
      // try next
    }
  }

  if (resolvedBase) {
    try {
      const summary = await git.diffSummary([`${resolvedBase}...HEAD`]);
      for (const f of summary.files) {
        changedSet.add(f.file.replace(/\\/g, "/"));
      }
      const diffText = await git.diff([`${resolvedBase}...HEAD`, "--stat"]);
      if (diffText.trim()) diffParts.push(diffText.trim());

      const rawDiff = await git.diff([`${resolvedBase}...HEAD`]);
      if (rawDiff.trim()) diffParts.push(rawDiff.slice(0, 3500));

      const logRes = await git.log({ from: resolvedBase, to: "HEAD", maxCount: 5 });
      for (const entry of logRes.all) {
        if (entry.message) commitMessages.push(entry.message.split("\n")[0] ?? "");
      }
    } catch {
      // ignore if diff range invalid (e.g. single commit repo)
    }
  }

  // Also include working tree & staged changes
  try {
    const status = await git.status();
    for (const file of [
      ...status.modified,
      ...status.created,
      ...status.renamed.map((r) => r.to),
      ...status.not_added,
      ...status.staged,
    ]) {
      if (file) changedSet.add(file.replace(/\\/g, "/"));
    }
    const wtDiff = await git.diff();
    if (wtDiff.trim()) {
      diffParts.push(wtDiff.slice(0, 3500));
    }
  } catch {
    // ignore
  }

  const changedFiles = Array.from(changedSet).filter(
    (f) => !f.startsWith(".uiguard/") && f !== ".uiguard.json"
  );

  const intentSummary =
    options.intentOverride ??
    (commitMessages.length > 0
      ? `${commitMessages.join("; ")} (files: ${changedFiles.slice(0, 8).join(", ") || "none"})`
      : changedFiles.length > 0
        ? `Local changes affecting ${changedFiles.slice(0, 8).join(", ")}`
        : `Clean working tree on branch ${branch}; verifying configured routes.`);

  return {
    isGitRepo: true,
    branch,
    baseRef: resolvedBase ?? baseRef,
    commitSha,
    changedFiles,
    diffExcerpt: diffParts.join("\n").slice(0, 5000),
    intentSummary,
  };
}

async function buildReverseDependencyGraph(
  projectRoot: string,
  sourceDir?: string
): Promise<{
  reverseGraph: Map<string, Set<string>>;
  moduleCount: number;
}> {
  const reverseGraph = new Map<string, Set<string>>();
  if (!sourceDir) {
    return { reverseGraph, moduleCount: 0 };
  }

  try {
    const relSource = path.relative(projectRoot, sourceDir) || ".";
    const result = await cruise([relSource], {
      doNotFollow: { path: "node_modules" },
      exclude: { path: "node_modules|dist|\\.uiguard" },
    });
    const output = result.output as ICruiseResult;
    const modules = output.modules ?? [];
    for (const mod of modules) {
      const from = normalizeRelPath(projectRoot, mod.source);
      for (const dep of mod.dependencies ?? []) {
        if (!dep.resolved || dep.resolved.includes("node_modules")) continue;
        const to = normalizeRelPath(projectRoot, dep.resolved);
        let importers = reverseGraph.get(to);
        if (!importers) {
          importers = new Set<string>();
          reverseGraph.set(to, importers);
        }
        importers.add(from);
      }
    }
    return { reverseGraph, moduleCount: modules.length };
  } catch {
    return { reverseGraph, moduleCount: 0 };
  }
}

function collectTransitiveImporters(
  seeds: string[],
  reverseGraph: Map<string, Set<string>>
): string[] {
  const visited = new Set<string>(seeds);
  const queue = [...seeds];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const importers = reverseGraph.get(curr);
    if (!importers) continue;
    for (const imp of importers) {
      if (!visited.has(imp)) {
        visited.add(imp);
        queue.push(imp);
      }
    }
  }
  return Array.from(visited);
}

export async function analyzeChangeImpact(
  projectRoot: string,
  config: ResolvedUIGuardConfig,
  options: ImpactAnalysisOptions = {}
): Promise<VerificationPlan> {
  const routes = options.routes && options.routes.length > 0 ? options.routes : config.routes;
  const baseRef = options.baseRefOverride ?? config.baseRef;

  if (options.urlOnly) {
    const expectedSet = new Set<string>(options.expectedRoutesOverride ?? []);
    const expectedChangeRoutes: string[] = [];
    const regressionGuardRoutes: string[] = [];
    const routeZoneMap: Record<string, "expected" | "regression_guard"> = {};

    for (const route of routes) {
      if (expectedSet.has(route)) {
        expectedChangeRoutes.push(route);
        routeZoneMap[route] = "expected";
      } else {
        regressionGuardRoutes.push(route);
        routeZoneMap[route] = "regression_guard";
      }
    }

    return {
      git: {
        isGitRepo: false,
        branch: "black-box",
        baseRef: "baseline",
        commitSha: "live-url",
        changedFiles: [],
        diffExcerpt: "",
        intentSummary:
          options.intentOverride?.trim() ||
          `纯 URL 黑盒验证：${config.targetUrl}（共 ${routes.length} 条路由）`,
      },
      globalImpact: false,
      expectedChangeRoutes,
      regressionGuardRoutes,
      routeZoneMap,
      targetInvariants: [
        "noUncaughtExceptions",
        "noConsoleErrors",
        "noHttpErrorCodes",
        "noUnhandledPromiseRejections",
      ],
      dependencyModuleCount: 0,
      impactedFiles: [],
    };
  }

  const [git, sourceDir] = await Promise.all([
    analyzeGitChanges(projectRoot, baseRef, options),
    Promise.resolve(detectSourceDir(projectRoot, config.sourceDir)),
  ]);

  const { reverseGraph, moduleCount } = await buildReverseDependencyGraph(
    projectRoot,
    sourceDir
  );

  const globalImpact = git.changedFiles.some((file) =>
    isGlobalStyleOrLayoutFile(file, config.globalStylePatterns)
  );

  // Exclude global files when mapping route-specific changes so modifying index.css
  // does not falsely treat every page importing it as an "expected" change.
  const routeSpecificChangedFiles = git.changedFiles.filter(
    (file) => !isGlobalStyleOrLayoutFile(file, config.globalStylePatterns)
  );
  const impactedFiles = collectTransitiveImporters(
    routeSpecificChangedFiles,
    reverseGraph
  );

  const expectedSet = new Set<string>(options.expectedRoutesOverride ?? []);
  if (expectedSet.size === 0) {
    for (const route of routes) {
      if (
        impactedFiles.some((file) => routeMatchesFile(route, file, config.routeMap))
      ) {
        expectedSet.add(route);
      }
    }
  }

  const expectedChangeRoutes: string[] = [];
  const regressionGuardRoutes: string[] = [];
  const routeZoneMap: Record<string, "expected" | "regression_guard"> = {};

  for (const route of routes) {
    if (expectedSet.has(route)) {
      expectedChangeRoutes.push(route);
      routeZoneMap[route] = "expected";
    } else {
      regressionGuardRoutes.push(route);
      routeZoneMap[route] = "regression_guard";
    }
  }

  // If globalImpact or empty route list, ensure all core routes stay guarded
  if (globalImpact && regressionGuardRoutes.length === 0 && expectedChangeRoutes.length === 0) {
    for (const route of routes) {
      regressionGuardRoutes.push(route);
      routeZoneMap[route] = "regression_guard";
    }
  }

  const targetInvariants = [
    "noUncaughtExceptions",
    "noConsoleErrors",
    "noHttpErrorCodes",
    "noUnhandledPromiseRejections",
  ];

  const diffLower = `${git.changedFiles.join(" ")} ${git.intentSummary} ${git.diffExcerpt}`.toLowerCase();
  if (
    diffLower.includes("filter") ||
    diffLower.includes("task") ||
    diffLower.includes("list") ||
    diffLower.includes("state")
  ) {
    targetInvariants.push("filterMatchesVisibleRows");
  }
  if (diffLower.includes("form") || diffLower.includes("save") || diffLower.includes("settings")) {
    targetInvariants.push("formSubmitPreservesStateWithoutError");
  }

  return {
    git,
    globalImpact,
    expectedChangeRoutes,
    regressionGuardRoutes,
    routeZoneMap,
    targetInvariants,
    dependencyModuleCount: moduleCount,
    impactedFiles: collectTransitiveImporters(git.changedFiles, reverseGraph),
  };
}
