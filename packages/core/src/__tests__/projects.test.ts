import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import sharp from "sharp";
import { analyzeChangeImpact } from "../analyzers/impact-analyzer.js";
import { createDefaultConfig, resolveConfig } from "../schema/config.js";
import { openUIGuardDatabase } from "../storage/db.js";
import { UIGuardRepository } from "../storage/repository.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-proj-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function makePng(filePath: string, r: number, g: number, b: number) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 80, height: 80, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toFile(filePath);
}

describe("Multi-Project storage & Black-box URL mode", () => {
  it("isolates baselines and ignore regions across multiple projects with identical routes", async () => {
    const stateDir = makeTempDir();
    const handle = openUIGuardDatabase(stateDir);
    const repo = new UIGuardRepository(handle.db, stateDir);

    try {
      const p1 = repo.createProject({
        name: "Marketing Site",
        mode: "url_only",
        targetUrl: "https://example.com",
        routes: ["/", "/pricing"],
      });
      const p2 = repo.createProject({
        name: "Admin Console",
        mode: "repo",
        targetUrl: "http://localhost:5173",
        repoPath: "/tmp/admin",
        sourceDir: "src",
        routes: ["/", "/dashboard"],
      });

      const img1 = path.join(stateDir, "tmp1.png");
      const img2 = path.join(stateDir, "tmp2.png");
      await makePng(img1, 10, 20, 30);
      await makePng(img2, 200, 100, 50);

      const b1 = repo.upsertBaseline({
        projectId: p1.id,
        route: "/",
        viewportKey: "1280x800",
        sourceImageAbsPath: img1,
        approvedFromRunId: "run_a",
      });
      const b2 = repo.upsertBaseline({
        projectId: p2.id,
        route: "/",
        viewportKey: "1280x800",
        sourceImageAbsPath: img2,
        approvedFromRunId: "run_b",
      });

      assert.notEqual(b1.imageHash, b2.imageHash);
      assert.equal(repo.listBaselines(p1.id).length, 1);
      assert.equal(repo.listBaselines(p2.id).length, 1);

      const stats = repo.listProjectsWithStats();
      assert.equal(stats.length, 2);
      const p1Stats = stats.find((s) => s.id === p1.id);
      assert.equal(p1Stats?.stats.baselineCount, 1);
      assert.equal(p1Stats?.mode, "url_only");

      const updated = repo.updateProject(p1.id, {
        name: "Marketing Site v2",
        routes: ["/", "/pricing", "/docs"],
      });
      assert.equal(updated?.name, "Marketing Site v2");
      assert.deepEqual(updated?.routes, ["/", "/pricing", "/docs"]);

      assert.equal(repo.deleteProject(p1.id), true);
      assert.equal(repo.listProjects().length, 1);
      assert.equal(repo.listBaselines(p1.id).length, 0);
      assert.equal(repo.listBaselines(p2.id).length, 1);
    } finally {
      handle.close();
    }
  });

  it("supports url_only black-box impact analysis without git or source files", async () => {
    const dir = makeTempDir();
    const cfg = resolveConfig(
      createDefaultConfig({
        targetUrl: "https://example.org",
        routes: ["/", "/about", "/pricing"],
      })
    );
    const plan = await analyzeChangeImpact(dir, cfg, {
      urlOnly: true,
      expectedRoutesOverride: ["/pricing"],
      intentOverride: "Black-box pricing page check",
    });

    assert.equal(plan.git.isGitRepo, false);
    assert.equal(plan.git.branch, "black-box");
    assert.equal(plan.dependencyModuleCount, 0);
    assert.deepEqual(plan.expectedChangeRoutes, ["/pricing"]);
    assert.deepEqual(plan.regressionGuardRoutes, ["/", "/about"]);
  });
});
