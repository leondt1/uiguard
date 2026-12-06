import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { compare } from "odiff-bin";
import { chromium } from "playwright";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const outDir = path.resolve(repoRoot, ".uiguard/spikes/visual");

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
  const baselinePath = path.join(outDir, "dashboard-baseline.png");
  const currentPath = path.join(outDir, "dashboard-regression.png");
  const diffPath = path.join(outDir, "dashboard-diff.png");
  const cropPath = path.join(outDir, "dashboard-diff-crop.png");

  console.log("[visual-spike] Starting target-app dev server...");
  const server = execa("pnpm", ["--filter", "@uiguard/target-app", "dev"], {
    cwd: repoRoot,
    reject: false,
  });

  try {
    await waitForServer("http://localhost:5173");

    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

      await page.goto("http://localhost:5173/dashboard?scenario=baseline", {
        waitUntil: "networkidle",
      });
      await page.screenshot({ path: baselinePath });

      await page.goto("http://localhost:5173/dashboard?scenario=style-regression", {
        waitUntil: "networkidle",
      });
      await page.screenshot({ path: currentPath });
    } finally {
      await browser.close();
    }

    const diffResult = await compare(baselinePath, currentPath, diffPath, {
      threshold: 0.1,
      antialiasing: true,
      failOnLayoutDiff: false,
      captureDiffLines: true,
    });

    if (diffResult.match) {
      throw new Error("Expected visual diff between baseline and style-regression, but matched!");
    }
    if (diffResult.reason !== "pixel-diff") {
      throw new Error(`Unexpected odiff reason: ${diffResult.reason}`);
    }

    const lines = diffResult.diffLines ?? [];
    const top = Math.max(0, Math.min(...lines) - 24);
    const bottom = Math.min(800, Math.max(...lines) + 24);
    const height = Math.max(1, bottom - top);

    await sharp(diffPath)
      .extract({ left: 0, top, width: 1280, height })
      .png({ compressionLevel: 9 })
      .toFile(cropPath);

    const cropStat = await fs.stat(cropPath);
    console.log("[visual-spike] SUCCESS:", {
      diffCount: diffResult.diffCount,
      diffPercentage: `${diffResult.diffPercentage.toFixed(2)}%`,
      diffBandY: { top, bottom, height },
      croppedBytes: cropStat.size,
      cropPath,
    });
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("[visual-spike] Failed:", err);
  process.exit(1);
});
