import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import type { ShrunkTraceStep } from "../schema/proof-bundle.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function resolveBombadilPackageDir(): string {
  const roots = [__dirname, process.cwd()];
  for (const start of roots) {
    let dir = path.resolve(start);
    for (let i = 0; i < 10; i++) {
      const candidate = path.join(dir, "node_modules/@antithesishq/bombadil");
      if (fs.existsSync(path.join(candidate, "bin/bombadil.js"))) {
        return candidate;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  throw new Error(
    "Could not locate @antithesishq/bombadil package directory in node_modules."
  );
}

export function resolveBombadilBin(): string {
  return path.join(resolveBombadilPackageDir(), "bin/bombadil.js");
}

export interface BombadilLiveFrame {
  stepIndex: number;
  url: string;
  action: string;
  imageAsset: string;
  clickPoint?: { x: number; y: number };
}

export interface BombadilRunOptions {
  targetUrl: string;
  specPath: string;
  runDir: string;
  stateDir: string;
  viewport: { width: number; height: number };
  timeLimit: string;
  shrinkTimeLimit: string;
  shrinkParallelism: number;
  headed?: boolean;
  headers?: Record<string, string>;
  cookies?: string[];
  onProgress?: (event: {
    status: "exploring" | "shrinking" | "extracting" | "passed" | "violated" | "error";
    message: string;
    rawStepCount?: number;
    shrunkStepCount?: number;
    violatedProperty?: string;
  }) => void;
  onLiveFrame?: (frame: BombadilLiveFrame) => void;
}

export interface BombadilRunResult {
  status: "passed" | "violated" | "error";
  rawStepCount?: number;
  violatedProperty?: string;
  shrinkFallback: boolean;
  shrinkFallbackReason?: string;
  shrunkSteps: ShrunkTraceStep[];
  errorMessage?: string;
}

interface RawBombadilTraceLine {
  index: number;
  screenshot_file?: string | null;
  metadata?: {
    timestamp?: number;
    action?: unknown;
    state?: {
      url?: string;
    };
    snapshots?: Array<{
      index: number;
      name: string;
      value: unknown;
      time?: number;
    }>;
    violations?: Array<{
      name?: string;
      violation?: unknown;
    }>;
  };
}

const BUILTIN_SNAPSHOT_NAMES = new Set([
  "clickablePoints",
  "body",
  "window",
  "canGoBack",
  "canGoForwardSameOrigin",
  "contentType",
  "lastAction",
  "activeInput",
  "consoleErrorEntries",
]);

function formatBombadilAction(action: unknown): string {
  if (action === null || action === undefined) {
    return "Initial load";
  }
  if (typeof action === "string") {
    return action;
  }
  if (typeof action !== "object") {
    return String(action);
  }

  const obj = action as Record<string, any>;
  if (obj.Click) {
    const fp = obj.Click.fingerprint ?? {};
    const label =
      fp.textContent ??
      fp.text_content ??
      fp.accessibleName ??
      fp.accessible_name ??
      fp.testId ??
      fp.test_id ??
      fp.id ??
      "";
    const tag = fp.tag ?? "element";
    const pt = obj.Click.point ?? { x: 0, y: 0 };
    return label
      ? `Click <${tag} "${String(label)}"> (${Math.round(pt.x)}, ${Math.round(pt.y)})`
      : `Click <${tag}> (${Math.round(pt.x)}, ${Math.round(pt.y)})`;
  }
  if (obj.DoubleClick) {
    const fp = obj.DoubleClick.fingerprint ?? {};
    const label = fp.textContent ?? fp.text_content ?? fp.tag ?? "element";
    return `DoubleClick "${String(label)}"`;
  }
  if (obj.TypeText) {
    return `TypeText "${String(obj.TypeText.text ?? "")}"`;
  }
  if (obj.PressKey) {
    return `PressKey (code=${String(obj.PressKey.code ?? "")})`;
  }
  if (obj.ScrollDown) {
    return `ScrollDown ${String(obj.ScrollDown.distance ?? 0)}px`;
  }
  if (obj.ScrollUp) {
    return `ScrollUp ${String(obj.ScrollUp.distance ?? 0)}px`;
  }
  if (obj.Custom) {
    return `Custom:${String(obj.Custom.name ?? "action")}`;
  }
  return JSON.stringify(action);
}

export function extractBombadilClickPoint(
  action: unknown
): { x: number; y: number } | undefined {
  if (!action || typeof action !== "object") return undefined;
  const obj = action as Record<string, any>;
  const pt = obj.Click?.point ?? obj.DoubleClick?.point;
  if (
    pt &&
    typeof pt.x === "number" &&
    typeof pt.y === "number" &&
    Number.isFinite(pt.x) &&
    Number.isFinite(pt.y)
  ) {
    return { x: Math.round(pt.x), y: Math.round(pt.y) };
  }
  return undefined;
}

function parseTraceLines(stdout: string): RawBombadilTraceLine[] {
  const results: RawBombadilTraceLine[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    try {
      results.push(JSON.parse(line) as RawBombadilTraceLine);
    } catch {
      // Skip partial/incomplete line while Bombadil is still flushing trace data
    }
  }
  return results;
}

function buildAuthCliArgs(
  headers?: Record<string, string>,
  cookies?: string[]
): string[] {
  const args: string[] = [];
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      args.push("--header", `${k}=${v}`);
    }
  }
  if (cookies) {
    for (const cookie of cookies) {
      if (cookie.trim()) {
        args.push("--cookie", cookie.trim());
      }
    }
  }
  return args;
}

function convertTraceLinesToSteps(
  lines: RawBombadilTraceLine[],
  stateDir: string,
  fallbackUrl: string
): ShrunkTraceStep[] {
  if (lines.length === 0) return [];
  const t0 = lines[0]?.metadata?.timestamp ?? 0;

  return lines.map((line) => {
    const meta = line.metadata ?? {};
    const tsUs = meta.timestamp ?? t0;
    const timestampMs = Math.max(0, Math.round((tsUs - t0) / 1000));
    const snapshots = meta.snapshots ?? [];

    const extractedState: Record<string, unknown> = {};
    const consoleErrors: string[] = [];

    for (const snap of snapshots) {
      if (snap.name === "consoleErrors" && Array.isArray(snap.value)) {
        for (const err of snap.value) {
          consoleErrors.push(typeof err === "string" ? err : JSON.stringify(err));
        }
      } else if (snap.name === "uncaughtExceptions" && Array.isArray(snap.value)) {
        for (const ex of snap.value) {
          consoleErrors.push(
            typeof ex === "object" && ex && "text" in ex
              ? String((ex as { text: unknown }).text)
              : JSON.stringify(ex)
          );
        }
      } else if (!BUILTIN_SNAPSHOT_NAMES.has(snap.name)) {
        extractedState[snap.name] = snap.value;
      }
    }

    const violations = meta.violations ?? [];
    const isViolationStep = violations.length > 0;
    if (isViolationStep) {
      extractedState.violatedProperties = violations
        .map((v) => v.name)
        .filter(Boolean);
    }

    let screenshotAsset = "";
    if (line.screenshot_file) {
      const absScreen = path.isAbsolute(line.screenshot_file)
        ? line.screenshot_file
        : path.resolve(process.cwd(), line.screenshot_file);
      screenshotAsset = path.relative(stateDir, absScreen).replace(/\\/g, "/");
    }

    return {
      index: line.index,
      timestampMs,
      action: formatBombadilAction(meta.action),
      url: meta.state?.url ?? fallbackUrl,
      screenshotAsset,
      extractedState,
      consoleErrors,
      isViolationStep,
    };
  });
}

export async function runBombadilExploration(
  opts: BombadilRunOptions
): Promise<BombadilRunResult> {
  const bombadilBin = resolveBombadilBin();
  await fsp.mkdir(opts.runDir, { recursive: true });

  const rawTracePath = path.join(opts.runDir, "bombadil-raw.trace");
  const shrunkTracePath = path.join(opts.runDir, "bombadil-shrunk.trace");
  const screensDir = path.join(opts.runDir, "trace-screens");
  const liveScreensDir = path.join(opts.runDir, "live-screens");
  await fsp.rm(screensDir, { recursive: true, force: true });
  await fsp.mkdir(screensDir, { recursive: true });
  if (opts.onLiveFrame) {
    await fsp.rm(liveScreensDir, { recursive: true, force: true });
    await fsp.mkdir(liveScreensDir, { recursive: true });
  }

  const authArgs = buildAuthCliArgs(opts.headers, opts.cookies);

  opts.onProgress?.({
    status: "exploring",
    message: `Starting Bombadil exploration on ${opts.targetUrl} (limit ${opts.timeLimit}${opts.headed ? ", headed Chrome" : ""})`,
  });

  const testArgs = [
    bombadilBin,
    "browser",
    "test",
    ...(opts.headed ? [] : ["--headless"]),
    "--exit-on-violation",
    "--time-limit",
    opts.timeLimit,
    "--width",
    String(opts.viewport.width),
    "--height",
    String(opts.viewport.height),
    "--output-path",
    rawTracePath,
    "--output-path-overwrite",
    ...authArgs,
    opts.targetUrl,
    opts.specPath,
  ];

  const testProc = execa(process.execPath, testArgs, {
    reject: false,
    timeout: 180_000,
  });

  let stopped = false;
  let polling = false;
  let lastEmittedIdx = -1;
  let activePollPromise: Promise<void> = Promise.resolve();

  const pollLiveFrame = async () => {
    if (stopped || polling || !opts.onLiveFrame) return;
    polling = true;
    try {
      if (!fs.existsSync(rawTracePath)) return;
      const stat = await fsp.stat(rawTracePath).catch(() => null);
      if (!stat || stat.size === 0) return;

      const rangeArg = lastEmittedIdx >= 0 ? `${lastEmittedIdx + 1}..` : "0..";
      const listRes = await execa(
        process.execPath,
        [bombadilBin, "trace", "--state", rangeArg, "--json", rawTracePath],
        { reject: false, timeout: 4_000 }
      );
      if (stopped || listRes.exitCode !== 0) return;

      const newLines = parseTraceLines(listRes.stdout);
      const latest = newLines[newLines.length - 1];
      if (!latest || latest.index <= lastEmittedIdx) return;

      const shotRes = await execa(
        process.execPath,
        [
          bombadilBin,
          "trace",
          "--state",
          String(latest.index),
          "--screenshots",
          liveScreensDir,
          "--json",
          rawTracePath,
        ],
        { reject: false, timeout: 4_000 }
      );
      if (stopped || shotRes.exitCode !== 0) return;

      const extracted = parseTraceLines(shotRes.stdout)[0];
      const shotFile = extracted?.screenshot_file;
      if (!shotFile) return;

      const absScreen = path.isAbsolute(shotFile)
        ? shotFile
        : path.resolve(process.cwd(), shotFile);
      if (!fs.existsSync(absScreen)) return;

      lastEmittedIdx = latest.index;
      const imageAsset = path
        .relative(opts.stateDir, absScreen)
        .replace(/\\/g, "/");
      const actionObj = extracted.metadata?.action ?? latest.metadata?.action;
      opts.onLiveFrame({
        stepIndex: latest.index,
        url: extracted.metadata?.state?.url ?? latest.metadata?.state?.url ?? opts.targetUrl,
        action: formatBombadilAction(actionObj),
        imageAsset,
        clickPoint: extractBombadilClickPoint(actionObj),
      });
    } catch {
      // Ignore transient read errors while Bombadil appends to the trace file
    } finally {
      polling = false;
    }
  };

  const pollTimer = opts.onLiveFrame
    ? setInterval(() => {
        activePollPromise = pollLiveFrame();
      }, 650)
    : undefined;

  let testResult;
  try {
    testResult = await testProc;
  } finally {
    stopped = true;
    if (pollTimer) clearInterval(pollTimer);
    await activePollPromise.catch(() => {});
  }

  // exitCode 1 => environment/launch failure
  if (testResult.exitCode === 1 || (testResult.exitCode !== 0 && testResult.exitCode !== 2)) {
    const errText =
      (testResult.stderr || testResult.stdout || "").trim().slice(-800) ||
      `Bombadil exited with code ${testResult.exitCode}`;
    opts.onProgress?.({
      status: "error",
      message: `Bombadil environment error: ${errText.slice(0, 160)}`,
    });
    return {
      status: "error",
      shrinkFallback: false,
      shrunkSteps: [],
      errorMessage: errText,
    };
  }

  // Inspect raw trace metadata
  const rawTraceJson = await execa(
    process.execPath,
    [bombadilBin, "trace", "--json", rawTracePath],
    { reject: false, timeout: 30_000 }
  );
  const rawLines =
    rawTraceJson.exitCode === 0 ? parseTraceLines(rawTraceJson.stdout) : [];
  const rawStepCount = rawLines.length;

  // exitCode 0 => all invariants passed
  if (testResult.exitCode === 0) {
    opts.onProgress?.({
      status: "passed",
      message: `All invariants passed across ${rawStepCount} exploration steps`,
      rawStepCount,
    });
    return {
      status: "passed",
      rawStepCount,
      shrinkFallback: false,
      shrunkSteps: [],
    };
  }

  // exitCode 2 => invariant violation detected; extract violated property & shrink
  const violatedLine = [...rawLines]
    .reverse()
    .find((l) => (l.metadata?.violations?.length ?? 0) > 0);
  const violatedProperty =
    violatedLine?.metadata?.violations?.[0]?.name ?? undefined;

  opts.onProgress?.({
    status: "shrinking",
    message: `Violation detected (${violatedProperty ?? "invariant"}) at step ${rawStepCount}; shrinking trace...`,
    rawStepCount,
    violatedProperty,
  });

  const shrinkArgs = [
    bombadilBin,
    "browser",
    "shrink",
    "--headless",
    "--width",
    String(opts.viewport.width),
    "--height",
    String(opts.viewport.height),
    "--trace",
    rawTracePath,
    ...(violatedProperty ? ["--property", violatedProperty] : []),
    "--output-path",
    shrunkTracePath,
    "--output-path-overwrite",
    "--parallelism",
    String(Math.max(1, opts.shrinkParallelism)),
    "--time-limit",
    opts.shrinkTimeLimit,
    ...authArgs,
    opts.targetUrl,
    opts.specPath,
  ];

  const shrinkResult = await execa(process.execPath, shrinkArgs, {
    reject: false,
    timeout: 180_000,
  });

  let shrinkFallback = false;
  let shrinkFallbackReason: string | undefined;
  let traceToExtract = shrunkTracePath;

  if (shrinkResult.exitCode !== 0) {
    shrinkFallback = true;
    shrinkFallbackReason =
      (shrinkResult.stderr || shrinkResult.stdout || "")
        .trim()
        .slice(-400) || `shrink exited with code ${shrinkResult.exitCode}`;
    traceToExtract = rawTracePath;
  }

  opts.onProgress?.({
    status: "extracting",
    message: shrinkFallback
      ? `Shrink failed; extracting original trace (${rawStepCount} steps)`
      : `Extracting shrunk trace screenshots and states`,
    rawStepCount,
    violatedProperty,
  });

  const extractResult = await execa(
    process.execPath,
    [
      bombadilBin,
      "trace",
      "--screenshots",
      screensDir,
      "--json",
      traceToExtract,
    ],
    {
      reject: false,
      timeout: 30_000,
    }
  );

  if (extractResult.exitCode !== 0) {
    return {
      status: "error",
      rawStepCount,
      violatedProperty,
      shrinkFallback,
      shrinkFallbackReason,
      shrunkSteps: [],
      errorMessage: `Failed to extract trace: ${extractResult.stderr || extractResult.stdout}`,
    };
  }

  const finalLines = parseTraceLines(extractResult.stdout);
  // If raw trace was huge and shrink fell back, limit kept steps to last 20 for UI responsiveness
  const boundedLines =
    shrinkFallback && finalLines.length > 25 ? finalLines.slice(-25) : finalLines;

  const shrunkSteps = convertTraceLinesToSteps(
    boundedLines,
    opts.stateDir,
    opts.targetUrl
  );

  opts.onProgress?.({
    status: "violated",
    message: `Captured ${shrunkSteps.length} reproduction steps (from ${rawStepCount} raw steps)`,
    rawStepCount,
    shrunkStepCount: shrunkSteps.length,
    violatedProperty,
  });

  return {
    status: "violated",
    rawStepCount,
    violatedProperty,
    shrinkFallback,
    shrinkFallbackReason,
    shrunkSteps,
  };
}
