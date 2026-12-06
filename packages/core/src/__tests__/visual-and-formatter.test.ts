import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { compare } from "odiff-bin";
import sharp from "sharp";
import { formatMcpDiagnostic } from "../reporter/mcp-formatter.js";
import { clusterLinesToBoxes } from "../runners/visual-runner.js";
import { resolveRouteUrl } from "../schema/config.js";
import type { ProofBundle } from "../schema/proof-bundle.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-vis-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Visual diff utilities, URL resolution, and MCP formatter", () => {
  it("clusters diff lines and respects odiff ignoreRegions", async () => {
    const dir = makeTempDir();
    const baseImg = path.join(dir, "base.png");
    const currImg = path.join(dir, "curr.png");
    const diffImg = path.join(dir, "diff.png");

    // 200x200 dark image with a bright patch at (120..160, 20..50)
    await sharp({
      create: { width: 200, height: 200, channels: 4, background: { r: 20, g: 20, b: 25, alpha: 1 } },
    })
      .png()
      .toFile(baseImg);

    const patch = await sharp({
      create: { width: 40, height: 30, channels: 4, background: { r: 240, g: 60, b: 60, alpha: 1 } },
    })
      .png()
      .toBuffer();

    await sharp({
      create: { width: 200, height: 200, channels: 4, background: { r: 20, g: 20, b: 25, alpha: 1 } },
    })
      .composite([{ input: patch, left: 120, top: 20 }])
      .png()
      .toFile(currImg);

    const unmasked = await compare(baseImg, currImg, diffImg, {
      captureDiffLines: true,
      captureDiffCols: true,
    });
    assert.equal(unmasked.match, false);
    if (!unmasked.match && unmasked.reason === "pixel-diff") {
      const boxes = clusterLinesToBoxes(unmasked.diffLines, unmasked.diffCols, 200, 200, 4);
      assert.equal(boxes.length, 1);
      assert.ok(boxes[0]!.x <= 120 && boxes[0]!.y <= 20);
    }

    const masked = await compare(baseImg, currImg, diffImg, {
      ignoreRegions: [{ x1: 118, y1: 18, x2: 162, y2: 52 }],
    });
    assert.equal(masked.match, true);
  });

  it("resolves route URLs while preserving scenario query params", () => {
    assert.equal(
      resolveRouteUrl("http://localhost:5173", "/dashboard", { scenario: "race-bug" }),
      "http://localhost:5173/dashboard?scenario=race-bug"
    );
    assert.equal(
      resolveRouteUrl("http://localhost:5173/?scenario=baseline", "/tasks"),
      "http://localhost:5173/tasks?scenario=baseline"
    );
  });

  it("formats compact MCP diagnostic without embedding base64 images", () => {
    const bundle: ProofBundle = {
      schemaVersion: "1.0",
      runId: "run_mcp_1",
      createdAt: "2026-12-06T06:00:00.000Z",
      git: {
        branch: "fix/race",
        baseRef: "main",
        commitSha: "1112223",
        changedFiles: ["src/App.tsx"],
        intentSummary: "Fix task filter race",
      },
      overallVerdict: "REGRESSION_DETECTED",
      metrics: {
        durationMs: 4200,
        invariantPassed: 4,
        invariantFailed: 1,
        unexpectedRegressions: 1,
        expectedChanges: 1,
        tokens: { input: 500, output: 100, totalUsd: 0.002 },
      },
      bombadil: {
        status: "violated",
        specPath: "specs/uiguard.spec.ts",
        specAutoFixAttempts: 1,
        usedDefaultFallback: false,
        violatedProperty: "filterMatchesVisibleRows",
        rawStepCount: 40,
        shrunkSteps: [
          {
            index: 0,
            timestampMs: 0,
            action: "Initial load",
            url: "http://localhost:5173/tasks",
            screenshotAsset: "runs/run_mcp_1/trace-screens/0.jpeg",
            extractedState: { filter: "all" },
            consoleErrors: [],
            isViolationStep: false,
          },
          {
            index: 1,
            timestampMs: 320,
            action: 'Click <button "仅看高优先级">',
            url: "http://localhost:5173/tasks",
            screenshotAsset: "runs/run_mcp_1/trace-screens/1.jpeg",
            extractedState: { filter: "high" },
            consoleErrors: [],
            isViolationStep: true,
          },
        ],
        aiRootCause: "Stale low-priority rows appended",
        suggestedFix: "Reset list before applying filter",
      },
      visualDiffs: [
        {
          route: "/dashboard",
          zone: "regression_guard",
          verdict: "BREAKING_REGRESSION",
          confidence: 0.96,
          diffPercentage: 3.4,
          currentAsset: "runs/run_mcp_1/visual/dashboard/current.png",
          boundingBoxes: [{ x: 0, y: 0, width: 200, height: 80 }],
          aiSummary: "Sidebar shifted",
          hitlStatus: "pending",
        },
        {
          route: "/settings",
          zone: "expected",
          verdict: "EXPECTED_CHANGE",
          confidence: 0.98,
          diffPercentage: 5.1,
          currentAsset: "runs/run_mcp_1/visual/settings/current.png",
          boundingBoxes: [],
          aiSummary: "Updated Save button",
          hitlStatus: "pending",
        },
      ],
    };

    const diag = formatMcpDiagnostic(bundle, {
      workbenchUrl: "http://127.0.0.1:4173/runs/run_mcp_1",
    });

    assert.equal(diag.structured.visualRegressions.length, 1);
    assert.equal(diag.structured.visualRegressions[0]?.route, "/dashboard");
    assert.equal(diag.structured.bombadil.shrunkStepCount, 2);
    assert.ok(!diag.summaryText.includes("data:image/"));
    assert.ok(diag.summaryText.includes("filterMatchesVisibleRows"));
    assert.ok(diag.summaryText.includes("http://127.0.0.1:4173/runs/run_mcp_1"));
  });
});
