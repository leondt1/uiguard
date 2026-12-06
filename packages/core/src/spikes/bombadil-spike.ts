import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const specFile = path.resolve(__dirname, "tasks-race.spec.ts");
const outDir = path.resolve(repoRoot, ".uiguard/spikes/bombadil");
const targetUrl = "http://localhost:5173/tasks?scenario=race-bug";

async function waitForServer(url: string, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for target server at ${url}`);
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  const rawTrace = path.join(outDir, "raw.trace");
  const shrunkTrace = path.join(outDir, "shrunk.trace");
  const screensDir = path.join(outDir, "screens");
  await fs.rm(screensDir, { recursive: true, force: true });
  await fs.mkdir(screensDir, { recursive: true });

  console.log("[bombadil-spike] Starting target-app dev server...");
  const server = execa("pnpm", ["--filter", "@uiguard/target-app", "dev"], {
    cwd: repoRoot,
    reject: false,
  });

  try {
    await waitForServer("http://localhost:5173");
    console.log("[bombadil-spike] Target app ready at http://localhost:5173");

    console.log("[bombadil-spike] Running bombadil browser test against race-bug scenario...");
    const testResult = await execa(
      "npx",
      [
        "bombadil",
        "browser",
        "test",
        "--headless",
        "--exit-on-violation",
        "--time-limit",
        "20s",
        "--width",
        "1280",
        "--height",
        "800",
        "--output-path",
        rawTrace,
        "--output-path-overwrite",
        targetUrl,
        specFile,
      ],
      {
        cwd: path.resolve(repoRoot, "packages/core"),
        reject: false,
      }
    );

    console.log(`[bombadil-spike] test exitCode=${testResult.exitCode}`);
    if (testResult.exitCode !== 2) {
      console.log(testResult.stdout.slice(-1500));
      console.error(testResult.stderr.slice(-1500));
      throw new Error(`Expected exitCode 2 (violation detected), got ${testResult.exitCode}`);
    }

    const rawInspect = await execa("npx", ["bombadil", "trace", "--json", rawTrace], {
      cwd: path.resolve(repoRoot, "packages/core"),
    });
    const rawStepCount = rawInspect.stdout.trim().split("\n").filter(Boolean).length;
    console.log(`[bombadil-spike] Violation detected! Raw trace steps: ${rawStepCount}`);

    console.log("[bombadil-spike] Running bombadil browser shrink...");
    const shrinkResult = await execa(
      "npx",
      [
        "bombadil",
        "browser",
        "shrink",
        "--headless",
        "--width",
        "1280",
        "--height",
        "800",
        "--trace",
        rawTrace,
        "--property",
        "filterMatchesVisibleRows",
        "--output-path",
        shrunkTrace,
        "--output-path-overwrite",
        "--parallelism",
        "2",
        "--time-limit",
        "30s",
        targetUrl,
        specFile,
      ],
      {
        cwd: path.resolve(repoRoot, "packages/core"),
        reject: false,
      }
    );

    console.log(`[bombadil-spike] shrink exitCode=${shrinkResult.exitCode}`);
    if (shrinkResult.exitCode !== 0) {
      console.log("[bombadil-spike] shrink stdout:", shrinkResult.stdout.slice(-1000));
      console.error("[bombadil-spike] shrink stderr:", shrinkResult.stderr.slice(-1000));
    }
    const traceToExtract = shrinkResult.exitCode === 0 ? shrunkTrace : rawTrace;

    const traceJson = await execa(
      "npx",
      ["bombadil", "trace", "--screenshots", screensDir, "--json", traceToExtract],
      { cwd: path.resolve(repoRoot, "packages/core") }
    );

    const states = traceJson.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    const screenFiles = await fs.readdir(screensDir);
    console.log(
      `[bombadil-spike] SUCCESS: shrunk ${rawStepCount} -> ${states.length} steps, extracted ${screenFiles.length} screenshots`
    );
    console.log("[bombadil-spike] Sample trace state keys:", Object.keys(states[0] ?? {}));
    console.log("[bombadil-spike] Final state sample:", JSON.stringify(states[states.length - 1], null, 2).slice(0, 800));
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("[bombadil-spike] Failed:", err);
  process.exit(1);
});
