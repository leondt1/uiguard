import type { ProjectMode } from "./proof-bundle.js";

export interface ProjectAuthConfig {
  headers: Record<string, string>;
  cookies: string[];
  playwrightStorageState?: string;
}

export interface ProjectModelsConfig {
  planner: { provider: string; id: string };
  vision: { provider: string; id: string };
}

export interface ProjectRecord {
  id: string;
  name: string;
  description: string | null;
  mode: ProjectMode;
  targetUrl: string;
  repoPath: string | null;
  sourceDir: string | null;
  baseRef: string;
  routes: string[];
  viewport: { width: number; height: number };
  bombadilEnabled: boolean;
  bombadilTimeLimit: string;
  auth: ProjectAuthConfig;
  models: ProjectModelsConfig;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectWithStats extends ProjectRecord {
  stats: {
    runCount: number;
    passedCount: number;
    passRate: number;
    baselineCount: number;
    ignoreRegionCount: number;
    totalCostUsd: number;
    latestRun?: {
      id: string;
      status: string;
      overallVerdict: string;
      durationMs: number;
      costUsd: number;
      createdAt: string;
    };
  };
}

export interface CreateProjectInput {
  id?: string;
  name: string;
  description?: string;
  mode: ProjectMode;
  targetUrl: string;
  repoPath?: string;
  sourceDir?: string;
  baseRef?: string;
  routes?: string[];
  viewport?: { width: number; height: number };
  bombadilEnabled?: boolean;
  bombadilTimeLimit?: string;
  auth?: Partial<ProjectAuthConfig>;
  models?: Partial<ProjectModelsConfig>;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string | null;
  mode?: ProjectMode;
  targetUrl?: string;
  repoPath?: string | null;
  sourceDir?: string | null;
  baseRef?: string;
  routes?: string[];
  viewport?: { width: number; height: number };
  bombadilEnabled?: boolean;
  bombadilTimeLimit?: string;
  auth?: Partial<ProjectAuthConfig>;
  models?: Partial<ProjectModelsConfig>;
}

export interface ProbeTargetResult {
  reachable: boolean;
  targetUrl: string;
  statusCode?: number;
  title?: string;
  latencyMs: number;
  discoveredRoutes: string[];
  error?: string;
}
