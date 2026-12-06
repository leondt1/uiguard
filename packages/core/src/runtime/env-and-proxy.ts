import fs from "node:fs";
import path from "node:path";
import { EnvHttpProxyAgent, setGlobalDispatcher } from "undici";

let proxyInitialized = false;
const loadedEnvPaths = new Set<string>();

function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(" #");
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    result[key] = value;
  }
  return result;
}

/**
 * Walk upward from startDir looking for `.env` files and populate missing keys in `process.env`.
 */
export function loadNearestEnv(startDir: string = process.cwd()): string[] {
  const loaded: string[] = [];
  let dir = path.resolve(startDir);

  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, ".env");
    if (fs.existsSync(candidate) && !loadedEnvPaths.has(candidate)) {
      try {
        const content = fs.readFileSync(candidate, "utf8");
        const parsed = parseEnvContent(content);
        for (const [k, v] of Object.entries(parsed)) {
          if (process.env[k] === undefined || process.env[k] === "") {
            process.env[k] = v;
          }
        }
        loadedEnvPaths.add(candidate);
        loaded.push(candidate);
      } catch {
        // Ignore unreadable .env
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return loaded;
}

/**
 * Ensure Node fetch / undici honors HTTP_PROXY / HTTPS_PROXY / NO_PROXY even when
 * the process was started without `NODE_USE_ENV_PROXY=1`.
 */
export function configureProxyDispatcher(): boolean {
  if (proxyInitialized) return true;
  const hasProxyEnv = Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy
  );
  if (!hasProxyEnv) {
    proxyInitialized = true;
    return false;
  }

  try {
    setGlobalDispatcher(
      new EnvHttpProxyAgent({
        httpProxy: process.env.HTTP_PROXY || process.env.http_proxy,
        httpsProxy: process.env.HTTPS_PROXY || process.env.https_proxy,
        noProxy: process.env.NO_PROXY || process.env.no_proxy,
      })
    );
    proxyInitialized = true;
    return true;
  } catch {
    return false;
  }
}

export function initializeUIGuardRuntime(projectRoot: string = process.cwd()): {
  loadedEnvFiles: string[];
  proxyConfigured: boolean;
} {
  const loadedEnvFiles = loadNearestEnv(projectRoot);
  if (projectRoot !== process.cwd()) {
    loadedEnvFiles.push(...loadNearestEnv(process.cwd()));
  }
  const proxyConfigured = configureProxyDispatcher();
  return { loadedEnvFiles, proxyConfigured };
}
