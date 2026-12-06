import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  getStateDir,
  openUIGuardDatabase,
  UIGuardRepository,
  type ProofBundle,
} from "@uiguard/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliBinPath = path.resolve(__dirname, "../../dist/index.js");

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-mcp-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("UIGuard MCP stdio server", () => {
  it("completes stdio handshake, lists verify_ui_proof & get_proof_summary, and returns compact summary", async () => {
    const projectRoot = makeTempProject();
    const stateDir = getStateDir(projectRoot);
    const handle = openUIGuardDatabase(stateDir);
    const repo = new UIGuardRepository(handle.db, stateDir);

    const bundle: ProofBundle = {
      schemaVersion: "1.0",
      runId: "run_mcp_smoke",
      createdAt: "2026-12-06T06:00:00.000Z",
      git: {
        branch: "main",
        baseRef: "main",
        commitSha: "abc",
        changedFiles: ["src/App.tsx"],
        intentSummary: "Smoke test run",
      },
      overallVerdict: "PASS",
      metrics: {
        durationMs: 900,
        invariantPassed: 4,
        invariantFailed: 0,
        unexpectedRegressions: 0,
        expectedChanges: 0,
        tokens: { input: 0, output: 0, totalUsd: 0 },
      },
      bombadil: {
        status: "passed",
        specPath: "specs/uiguard.spec.ts",
        specAutoFixAttempts: 0,
        usedDefaultFallback: false,
        shrunkSteps: [],
      },
      visualDiffs: [],
    };
    repo.saveCompletedRun(bundle);
    handle.close();

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliBinPath, "mcp"],
      cwd: projectRoot,
    });

    const client = new Client({ name: "uiguard-test-client", version: "1.0.0" });
    await client.connect(transport);

    try {
      const tools = await client.listTools();
      const toolNames = tools.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, ["get_proof_summary", "verify_ui_proof"]);

      const summaryCall = await client.callTool({
        name: "get_proof_summary",
        arguments: {},
      });
      const contentArr = summaryCall.content as Array<{
        type: string;
        text?: string;
      }>;
      const textContent = contentArr.find((c) => c.type === "text");
      assert.ok(textContent && typeof textContent.text === "string");
      assert.ok(textContent.text.includes("run_mcp_smoke"));
      assert.ok(textContent.text.includes("Verdict: PASS"));
    } finally {
      await client.close();
    }
  });
});
