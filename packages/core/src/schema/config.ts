import fs from "node:fs/promises";
import path from "node:path";
import {
  arr,
  bool,
  compile,
  map,
  num,
  obj,
  opt,
  str,
  type Static,
} from "@earendil-works/pi-schema";

export const ModelRefSchema = obj({
  provider: str(),
  id: str(),
});

export const UIGuardConfigSchema = obj({
  targetUrl: str(),
  baseRef: opt(str()),
  routes: arr(str()),
  sourceDir: opt(str()),
  routeMap: opt(map(arr(str()))),
  globalStylePatterns: opt(arr(str())),
  viewport: opt(
    obj({
      width: num(),
      height: num(),
    })
  ),
  bombadil: opt(
    obj({
      enabled: opt(bool()),
      timeLimit: opt(str()),
      shrinkTimeLimit: opt(str()),
      shrinkParallelism: opt(num()),
      entryRoute: opt(str()),
      specPath: opt(str()),
    })
  ),
  auth: opt(
    obj({
      headers: opt(map(str())),
      cookies: opt(arr(str())),
      playwrightStorageState: opt(str()),
    })
  ),
  models: opt(
    obj({
      planner: opt(ModelRefSchema),
      vision: opt(ModelRefSchema),
    })
  ),
});

export type ModelRef = Static<typeof ModelRefSchema>;
export type UIGuardConfigInput = Static<typeof UIGuardConfigSchema>;

export interface ResolvedUIGuardConfig {
  targetUrl: string;
  baseRef: string;
  routes: string[];
  sourceDir?: string;
  routeMap: Record<string, string[]>;
  globalStylePatterns: string[];
  viewport: { width: number; height: number };
  bombadil: {
    enabled: boolean;
    timeLimit: string;
    shrinkTimeLimit: string;
    shrinkParallelism: number;
    entryRoute?: string;
    specPath?: string;
  };
  auth: {
    headers: Record<string, string>;
    cookies: string[];
    playwrightStorageState?: string;
  };
  models: {
    planner: ModelRef;
    vision: ModelRef;
  };
}

export const CONFIG_FILENAME = ".uiguard.json";
export const STATE_DIRNAME = ".uiguard";

const configValidator = compile(UIGuardConfigSchema);

export const DEFAULT_GLOBAL_STYLE_PATTERNS = [
  "index.css",
  "global.css",
  "globals.css",
  "tokens.css",
  "theme.css",
  "tailwind.config",
  "App.tsx",
  "App.jsx",
  "main.tsx",
  "main.jsx",
  "layout",
];

export function createDefaultConfig(overrides: Partial<UIGuardConfigInput> = {}): UIGuardConfigInput {
  return {
    targetUrl: overrides.targetUrl ?? "http://localhost:5173",
    baseRef: overrides.baseRef ?? "main",
    routes: overrides.routes ?? ["/dashboard", "/tasks", "/settings"],
    ...(overrides.sourceDir ? { sourceDir: overrides.sourceDir } : {}),
    ...(overrides.routeMap ? { routeMap: overrides.routeMap } : {}),
    viewport: overrides.viewport ?? { width: 1280, height: 800 },
    bombadil: overrides.bombadil ?? {
      enabled: true,
      timeLimit: "20s",
      shrinkTimeLimit: "30s",
      shrinkParallelism: 2,
    },
    auth: overrides.auth ?? {
      headers: {},
      cookies: [],
    },
    models: overrides.models ?? {
      planner: {
        provider: process.env.UIGUARD_PLANNER_PROVIDER || "openai",
        id: process.env.UIGUARD_PLANNER_MODEL || "gpt-6.2-sol",
      },
      vision: {
        provider: process.env.UIGUARD_VISION_PROVIDER || "openai",
        id: process.env.UIGUARD_VISION_MODEL || "gpt-6.2-sol",
      },
    },
  };
}

export function resolveConfig(raw: UIGuardConfigInput): ResolvedUIGuardConfig {
  const defaultPlannerProvider = process.env.UIGUARD_PLANNER_PROVIDER || "openai";
  const defaultPlannerModel = process.env.UIGUARD_PLANNER_MODEL || "gpt-6.2-sol";
  const defaultVisionProvider = process.env.UIGUARD_VISION_PROVIDER || "openai";
  const defaultVisionModel = process.env.UIGUARD_VISION_MODEL || "gpt-6.2-sol";

  return {
    targetUrl: raw.targetUrl.replace(/\/+$/, ""),
    baseRef: raw.baseRef ?? "main",
    routes: raw.routes.length > 0 ? raw.routes : ["/"],
    sourceDir: raw.sourceDir,
    routeMap: raw.routeMap ?? {},
    globalStylePatterns: raw.globalStylePatterns ?? DEFAULT_GLOBAL_STYLE_PATTERNS,
    viewport: raw.viewport ?? { width: 1280, height: 800 },
    bombadil: {
      enabled: raw.bombadil?.enabled ?? true,
      timeLimit: raw.bombadil?.timeLimit ?? "20s",
      shrinkTimeLimit: raw.bombadil?.shrinkTimeLimit ?? "30s",
      shrinkParallelism: raw.bombadil?.shrinkParallelism ?? 2,
      entryRoute: raw.bombadil?.entryRoute,
      specPath: raw.bombadil?.specPath,
    },
    auth: {
      headers: raw.auth?.headers ?? {},
      cookies: raw.auth?.cookies ?? [],
      playwrightStorageState: raw.auth?.playwrightStorageState,
    },
    models: {
      planner: raw.models?.planner ?? {
        provider: defaultPlannerProvider,
        id: defaultPlannerModel,
      },
      vision: raw.models?.vision ?? {
        provider: defaultVisionProvider,
        id: defaultVisionModel,
      },
    },
  };
}

export async function loadUIGuardConfig(
  projectRoot: string
): Promise<ResolvedUIGuardConfig> {
  const configPath = path.join(projectRoot, CONFIG_FILENAME);
  let rawText: string;
  try {
    rawText = await fs.readFile(configPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return resolveConfig(createDefaultConfig());
    }
    throw err;
  }

  const parsedJson = JSON.parse(rawText) as unknown;
  const validated = configValidator.validate(parsedJson);
  if (!validated.ok) {
    const details = validated.errors
      .map((e) => `${e.path || "<root>"}: ${e.message}`)
      .join("; ");
    throw new Error(`Invalid ${CONFIG_FILENAME}: ${details}`);
  }
  return resolveConfig(validated.value);
}

export async function saveUIGuardConfig(
  projectRoot: string,
  config: UIGuardConfigInput
): Promise<string> {
  const validated = configValidator.validate(config);
  if (!validated.ok) {
    const details = validated.errors
      .map((e) => `${e.path || "<root>"}: ${e.message}`)
      .join("; ");
    throw new Error(`Invalid UIGuard config: ${details}`);
  }
  const configPath = path.join(projectRoot, CONFIG_FILENAME);
  await fs.writeFile(configPath, JSON.stringify(validated.value, null, 2) + "\n", "utf8");
  return configPath;
}

export function getStateDir(projectRoot: string): string {
  return path.join(projectRoot, STATE_DIRNAME);
}

export function getViewportKey(viewport: { width: number; height: number }): string {
  return `${viewport.width}x${viewport.height}`;
}

export function sanitizeRouteKey(route: string): string {
  const normalized = route.trim() || "/";
  if (normalized === "/") return "root";
  return normalized
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "route";
}

export function resolveRouteUrl(
  baseUrl: string,
  route: string,
  extraQuery?: Record<string, string>
): string {
  const base = new URL(baseUrl);
  const routeUrl = new URL(route, base.origin);
  // Preserve query params from baseUrl first, then route, then extraQuery
  const merged = new URLSearchParams(base.search);
  for (const [k, v] of routeUrl.searchParams.entries()) {
    merged.set(k, v);
  }
  if (extraQuery) {
    for (const [k, v] of Object.entries(extraQuery)) {
      if (v !== undefined && v !== "") {
        merged.set(k, v);
      }
    }
  }
  const finalUrl = new URL(routeUrl.pathname, base.origin);
  finalUrl.search = merged.toString();
  return finalUrl.toString();
}
