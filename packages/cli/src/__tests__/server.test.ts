import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  getStateDir,
  openUIGuardDatabase,
  UIGuardRepository,
  type ProofBundle,
} from "@uiguard/core";
import { createWorkbenchApp, startWorkbenchServer } from "../server/app.js";

// Valid 1x1 PNG bytes (no sharp dependency needed in @uiguard/cli tests)
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-cli-srv-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function seedSampleRun(projectRoot: string) {
  const stateDir = getStateDir(projectRoot);
  const handle = openUIGuardDatabase(stateDir);
  const repo = new UIGuardRepository(handle.db, stateDir);

  const currPath = path.join(stateDir, "runs/run_srv_1/visual/dashboard/current.png");
  fs.mkdirSync(path.dirname(currPath), { recursive: true });
  fs.writeFileSync(currPath, PNG_1X1);

  const bundle: ProofBundle = {
    schemaVersion: "1.0",
    runId: "run_srv_1",
    createdAt: "2026-12-06T06:00:00.000Z",
    viewport: { width: 1280, height: 800 },
    git: {
      branch: "feat/demo",
      baseRef: "main",
      commitSha: "deadbeef",
      changedFiles: ["src/index.css"],
      intentSummary: "Update header spacing",
    },
    overallVerdict: "REGRESSION_DETECTED",
    metrics: {
      durationMs: 1500,
      invariantPassed: 4,
      invariantFailed: 0,
      unexpectedRegressions: 1,
      expectedChanges: 0,
      tokens: { input: 200, output: 40, totalUsd: 0.0008 },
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
        confidence: 0.94,
        diffPercentage: 2.5,
        currentAsset: "runs/run_srv_1/visual/dashboard/current.png",
        boundingBoxes: [{ x: 0, y: 0, width: 100, height: 40 }],
        aiSummary: "Sidebar shifted",
        hitlStatus: "pending",
      },
    ],
  };

  repo.saveCompletedRun(bundle);
  handle.close();
}

describe("Hono Workbench Server", () => {
  it("serves runs, defends /api/assets against path traversal, applies HITL, and exports HTML", async () => {
    const projectRoot = makeTempProject();
    await seedSampleRun(projectRoot);

    const srv = await startWorkbenchServer({
      projectRoot,
      port: 0,
      host: "127.0.0.1",
    });

    try {
      const health = await fetch(`${srv.url}/api/health`).then((r) => r.json());
      assert.equal(health.ok, true);
      assert.equal(health.hasWebBundle, true);

      const list = await fetch(`${srv.url}/api/runs`).then((r) => r.json());
      assert.equal(list.runs.length, 1);
      assert.equal(list.runs[0].id, "run_srv_1");

      // Valid asset fetch
      const validAsset = await fetch(
        `${srv.url}/api/assets/runs/run_srv_1/visual/dashboard/current.png`
      );
      assert.equal(validAsset.status, 200);
      assert.equal(validAsset.headers.get("content-type"), "image/png");

      // Path traversal defense (encoded & raw unnormalized HTTP paths never expose state.db)
      const trav1 = await fetch(`${srv.url}/api/assets/..%2F..%2Fetc%2Fpasswd`);
      assert.equal(trav1.status, 404);
      const trav2 = await fetch(`${srv.url}/api/assets/%2e%2e/state.db`);
      assert.equal(trav2.status, 404);
      const trav3 = await fetch(`${srv.url}/api/assets/state.db`);
      assert.equal(trav3.status, 404);

      const rawStatusAndBody = await new Promise<{ status: number; body: string }>(
        (resolve, reject) => {
          const req = http.get(
            {
              hostname: "127.0.0.1",
              port: srv.port,
              path: "/api/assets/../../state.db",
            },
            (res) => {
              let body = "";
              res.setEncoding("utf8");
              res.on("data", (chunk) => {
                body += chunk;
              });
              res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
            }
          );
          req.on("error", reject);
        }
      );
      assert.ok(!rawStatusAndBody.body.includes("SQLite format 3"));

      // Ignore region POST + GET + DELETE
      const ignRes = await fetch(`${srv.url}/api/routes/ignore-regions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          route: "/dashboard",
          x1: 10,
          y1: 10,
          x2: 50,
          y2: 30,
          label: "Clock",
        }),
      }).then((r) => r.json());
      assert.equal(ignRes.ok, true);

      // HITL decision approval
      const hitlRes = await fetch(`${srv.url}/api/runs/run_srv_1/decisions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          route: "/dashboard",
          decision: "approved_baseline",
        }),
      }).then((r) => r.json());
      assert.equal(hitlRes.ok, true);
      assert.equal(hitlRes.bundle.overallVerdict, "PASS");
      assert.equal(hitlRes.bundle.visualDiffs[0].hitlStatus, "approved_baseline");

      // Export singlefile HTML report
      const expRes = await fetch(`${srv.url}/api/runs/run_srv_1/export`, {
        method: "POST",
      }).then((r) => r.json());
      assert.equal(expRes.ok, true);
      assert.ok(fs.existsSync(expRes.outPath));
      const html = fs.readFileSync(expRes.outPath, "utf8");
      assert.ok(html.includes("window.__UIGUARD_REPORT__"));
      assert.ok(html.includes("data:image/webp;base64,"));

      // Check SPA index
      const spa = await fetch(`${srv.url}/runs/run_srv_1`);
      assert.equal(spa.status, 200);
      const spaHtml = await spa.text();
      assert.ok(spaHtml.includes("<div id=\"root\">"));

      // Multi-project CRUD & System Status API
      const sys = await fetch(`${srv.url}/api/system/status`).then((r) => r.json());
      assert.equal(sys.ok, true);
      assert.ok(sys.mcpSnippet?.mcpServers?.uiguard);

      const createdProj = await fetch(`${srv.url}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Black-Box Storefront",
          mode: "url_only",
          targetUrl: "https://example.com",
          routes: ["/", "/pricing"],
        }),
      }).then((r) => r.json());
      assert.equal(createdProj.ok, true);
      assert.equal(createdProj.project.mode, "url_only");

      const projList = await fetch(`${srv.url}/api/projects`).then((r) => r.json());
      assert.ok(projList.projects.length >= 2);

      const updatedProj = await fetch(
        `${srv.url}/api/projects/${encodeURIComponent(createdProj.project.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Black-Box Storefront v2" }),
        }
      ).then((r) => r.json());
      assert.equal(updatedProj.project.name, "Black-Box Storefront v2");

      const delProj = await fetch(
        `${srv.url}/api/projects/${encodeURIComponent(createdProj.project.id)}`,
        { method: "DELETE" }
      ).then((r) => r.json());
      assert.equal(delProj.ok, true);
    } finally {
      await srv.close();
    }
  });

  it("streams SSE terminal event for completed run", async () => {
    const projectRoot = makeTempProject();
    await seedSampleRun(projectRoot);
    const { app } = createWorkbenchApp({ projectRoot });
    const res = await app.request("/api/runs/run_srv_1/stream");
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes("event: pipeline"));
    assert.ok(text.includes("run_completed"));
  });
});
