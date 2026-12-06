import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { generateAndValidateSpec } from "../agents/spec-generator.js";
import type { VerificationPlan } from "../analyzers/impact-analyzer.js";
import { createDefaultConfig, resolveConfig } from "../schema/config.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-spec-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Stage 2 Spec Generator fallback", () => {
  it("gracefully falls back to Bombadil default invariants when credentials are unavailable", async () => {
    const projectRoot = makeTempDir();
    const stateDir = path.join(projectRoot, ".uiguard");
    const runDir = path.join(stateDir, "runs/run_fb");
    fs.mkdirSync(runDir, { recursive: true });

    const prevKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;

    try {
      const cfg = resolveConfig(
        createDefaultConfig({
          models: {
            planner: { provider: "openai", id: "gpt-6.2-sol" },
            vision: { provider: "openai", id: "gpt-6.2-sol" },
          },
        })
      );

      const plan: VerificationPlan = {
        git: {
          isGitRepo: false,
          branch: "workspace",
          baseRef: "main",
          commitSha: "working",
          changedFiles: [],
          diffExcerpt: "",
          intentSummary: "Test fallback",
        },
        globalImpact: false,
        expectedChangeRoutes: [],
        regressionGuardRoutes: ["/dashboard"],
        routeZoneMap: { "/dashboard": "regression_guard" },
        targetInvariants: ["noUncaughtExceptions"],
        dependencyModuleCount: 0,
        impactedFiles: [],
      };

      const res = await generateAndValidateSpec({
        projectRoot,
        stateDir,
        runDir,
        targetUrl: "http://localhost:5173",
        config: cfg,
        plan,
      });

      assert.equal(res.usedDefaultFallback, true);
      assert.equal(res.specTypecheckPassed, true);
      assert.ok(res.specSource.includes("@antithesishq/bombadil/browser/defaults"));
      assert.ok(fs.existsSync(res.specPath));
    } finally {
      if (prevKey !== undefined) {
        process.env.OPENAI_API_KEY = prevKey;
      }
    }
  });
});
