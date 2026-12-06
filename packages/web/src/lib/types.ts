import type {
  PipelineEvent,
  ProofBundle,
  ProjectWithStats,
  VisualDiffItem,
} from "@uiguard/core/types";

export interface RunSummary {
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

export interface BaselineItem {
  id: string;
  projectId: string;
  route: string;
  viewportKey: string;
  imagePath: string;
  imageHash: string;
  approvedFromRunId: string;
  updatedAt: string;
}

export interface IgnoreRegionItem {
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

export interface HitlMemoryItem {
  id: string;
  projectId: string;
  runId: string;
  route: string;
  decision: string;
  reason: string | null;
  patternFingerprint: string | null;
  createdAt: string;
}

export interface SystemStatus {
  ok: boolean;
  projectRoot: string;
  stateDir: string;
  apiKeys: {
    openai: boolean;
    anthropic: boolean;
    google: boolean;
  };
  defaultModels: {
    planner: { provider: string; id: string };
    vision: { provider: string; id: string };
  };
  mcpSnippet: Record<string, unknown>;
  summary: {
    projectCount: number;
    totalRuns: number;
    totalPassed: number;
    overallPassRate: number;
    totalCostUsd: number;
  };
}

export type AppRoute =
  | { page: "home" }
  | { page: "new_project" }
  | { page: "project_runs"; projectId: string }
  | { page: "project_baselines"; projectId: string }
  | { page: "project_settings"; projectId: string }
  | { page: "run_detail"; runId: string }
  | { page: "integrations" };

export function parseAppRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/") return { page: "home" };
  if (clean === "/projects/new") return { page: "new_project" };
  if (clean === "/integrations") return { page: "integrations" };

  const runMatch = clean.match(/^\/runs\/([^/]+)$/);
  if (runMatch?.[1]) {
    return { page: "run_detail", runId: decodeURIComponent(runMatch[1]) };
  }

  const projSub = clean.match(/^\/projects\/([^/]+)\/(runs|baselines|settings)$/);
  if (projSub?.[1] && projSub[2]) {
    const projectId = decodeURIComponent(projSub[1]);
    if (projSub[2] === "baselines") return { page: "project_baselines", projectId };
    if (projSub[2] === "settings") return { page: "project_settings", projectId };
    return { page: "project_runs", projectId };
  }

  const projMatch = clean.match(/^\/projects\/([^/]+)$/);
  if (projMatch?.[1]) {
    return { page: "project_runs", projectId: decodeURIComponent(projMatch[1]) };
  }

  return { page: "home" };
}

declare global {
  interface Window {
    __UIGUARD_REPORT__?: ProofBundle;
  }
}

export function resolveAssetSrc(assetPath?: string): string | undefined {
  if (!assetPath) return undefined;
  if (assetPath.startsWith("data:") || assetPath.startsWith("http")) {
    return assetPath;
  }
  return `/api/assets/${assetPath.replace(/^\/+/, "")}`;
}

export function isActiveRegression(item: VisualDiffItem): boolean {
  const isRisky =
    item.verdict === "BREAKING_REGRESSION" || item.verdict === "NEEDS_REVIEW";
  if (!isRisky) return false;
  return item.hitlStatus !== "approved_baseline" && item.hitlStatus !== "ignored_noise";
}

export function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatTimestampSec(ms: number): string {
  const totalSec = ms / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(2).padStart(5, "0");
  return `${String(mins).padStart(2, "0")}:${secs}`;
}

export function formatCompactTokens(input: number, output: number): string {
  const total = input + output;
  if (total === 0) return "0 token";
  if (total < 1000) return `${total} token`;
  return `${(total / 1000).toFixed(1)}K token`;
}

export function formatVerdictZh(verdict?: string): string {
  switch (verdict) {
    case "PASS":
      return "全部通过";
    case "REGRESSION_DETECTED":
      return "发现问题";
    case "NEEDS_REVIEW":
      return "待人工复核";
    case "ENV_ERROR":
      return "运行异常";
    default:
      return verdict || "未知状态";
  }
}

export type LiveLogEntry = {
  id: string;
  timestamp: string;
  event: PipelineEvent;
};

export type ThemeMode = "system" | "dark" | "light";
export type { ProjectWithStats };
