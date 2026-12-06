import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import sharp from "sharp";
import type { ProofBundle } from "../schema/proof-bundle.js";
import { openUIGuardDatabase } from "../storage/db.js";
import { UIGuardRepository } from "../storage/repository.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-repo-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function makePng(filePath: string, r: number, g: number, b: number) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 100, height: 100, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toFile(filePath);
}

describe("UIGuardRepository & SQLite storage", () => {
  it("persists runs, baselines, ignore regions, and applies HITL baseline approval", async () => {
    const stateDir = makeTempDir();
    const handle = openUIGuardDatabase(stateDir);
    const repo = new UIGuardRepository(handle.db, stateDir);

    try {
      const currentRel = "runs/run_001/visual/dashboard/current.png";
      await makePng(path.join(stateDir, currentRel), 30, 120, 220);

      const bundle: ProofBundle = {
        schemaVersion: "1.0",
        runId: "run_001",
        createdAt: "2026-12-06T06:00:00.000Z",
        viewport: { width: 1280, height: 800 },
        git: {
          branch: "feat/test",
          baseRef: "main",
          commitSha: "abc1234",
          changedFiles: ["src/index.css"],
          intentSummary: "Test style update",
        },
        overallVerdict: "REGRESSION_DETECTED",
        metrics: {
          durationMs: 1200,
          invariantPassed: 4,
          invariantFailed: 0,
          unexpectedRegressions: 1,
          expectedChanges: 0,
          tokens: { input: 100, output: 20, totalUsd: 0.0004 },
        },
        bombadil: {
          status: "passed",
          specPath: "specs/uiguard.spec.ts",
          specAutoFixAttempts: 0,
          usedDefaultFallback: false,
          shrunkSteps: [],
        },
        visualDiffs: [
          {
            route: "/dashboard",
            zone: "regression_guard",
            verdict: "BREAKING_REGRESSION",
            confidence: 0.95,
            diffPercentage: 4.2,
            currentAsset: currentRel,
            boundingBoxes: [{ x: 10, y: 20, width: 80, height: 30 }],
            aiSummary: "Sidebar shifted down",
            hitlStatus: "pending",
          },
        ],
      };

      repo.createRunningRun({
        id: "run_001",
        branch: "feat/test",
        commitSha: "abc1234",
        bundle,
      });
      repo.saveCompletedRun(bundle);

      const fetched = repo.getRunBundle("run_001");
      assert.equal(fetched?.overallVerdict, "REGRESSION_DETECTED");

      const ign = repo.addIgnoreRegion({
        route: "/dashboard",
        viewportKey: "1280x800",
        x1: 0,
        y1: 0,
        x2: 40,
        y2: 20,
        label: "Live Clock",
      });
      assert.equal(repo.listIgnoreRegions("/dashboard", "1280x800").length, 1);
      assert.equal(ign.label, "Live Clock");

      const hitl = repo.applyHitlDecision({
        runId: "run_001",
        route: "/dashboard",
        decision: "approved_baseline",
        reason: "Intentional redesign accepted",
      });

      assert.equal(hitl.bundle.overallVerdict, "PASS");
      assert.equal(hitl.bundle.metrics.unexpectedRegressions, 0);
      assert.equal(hitl.bundle.visualDiffs[0]?.hitlStatus, "approved_baseline");
      assert.ok(hitl.baselineUpdated?.imagePath);
      assert.ok(fs.existsSync(path.join(stateDir, hitl.baselineUpdated!.imagePath)));

      const memories = repo.getRecentRouteMemories("/dashboard");
      assert.equal(memories.length, 1);
      assert.equal(memories[0]?.decision, "approved_baseline");

      const latest = repo.getLatestRunBundle("feat/test");
      assert.equal(latest?.overallVerdict, "PASS");
    } finally {
      handle.close();
    }
  });
});
