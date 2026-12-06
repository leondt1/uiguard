import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  formatMcpDiagnostic,
  getStateDir,
  initializeUIGuardRuntime,
  openUIGuardDatabase,
  UIGuardRepository,
  VerificationPipeline,
} from "@uiguard/core";
import { z } from "zod";

export interface McpServerOptions {
  projectRoot?: string;
  workbenchBaseUrl?: string;
}

export function createUIGuardMcpServer(options: McpServerOptions = {}) {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  initializeUIGuardRuntime(projectRoot);
  const stateDir = getStateDir(projectRoot);
  const workbenchBaseUrl = options.workbenchBaseUrl ?? "http://127.0.0.1:4173";

  const server = new McpServer({
    name: "uiguard",
    version: "0.1.0",
  });

  server.registerTool(
    "verify_ui_proof",
    {
      title: "Verify UI Proof",
      description:
        "Run UIGuard's hybrid UI verification pipeline (git impact analysis -> Bombadil invariant exploration & trace shrinking -> Playwright/odiff visual regression check -> multimodal triage) and return compact structured diagnostics without large images.",
      inputSchema: {
        targetUrl: z
          .string()
          .optional()
          .describe("Optional target app URL override (defaults to .uiguard.json targetUrl)"),
        routes: z
          .array(z.string())
          .optional()
          .describe("Optional route list to scope visual verification"),
        mode: z
          .enum(["quick", "full"])
          .optional()
          .describe("quick = 12s exploration + changed routes; full = full exploration + all regression guard routes"),
        scenario: z
          .string()
          .optional()
          .describe("Optional scenario query parameter forwarded to targetUrl"),
        expectedRoutes: z
          .array(z.string())
          .optional()
          .describe("Optional list of routes explicitly intended to change"),
      },
    },
    async (args) => {
      try {
        const pipeline = new VerificationPipeline();
        const bundle = await pipeline.run({
          projectRoot,
          targetUrlOverride: args.targetUrl,
          routesOverride: args.routes,
          mode: args.mode,
          expectedRoutesOverride: args.expectedRoutes,
          extraQuery: args.scenario ? { scenario: args.scenario } : undefined,
        });

        const diag = formatMcpDiagnostic(bundle, {
          workbenchUrl: `${workbenchBaseUrl}/runs/${encodeURIComponent(bundle.runId)}`,
        });

        return {
          content: [{ type: "text", text: diag.summaryText }],
          structuredContent: diag.structured as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `UIGuard verification failed: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    }
  );

  server.registerTool(
    "get_proof_summary",
    {
      title: "Get Proof Summary",
      description:
        "Fetch the latest (or specified) UIGuard run verdict, shrunk reproduction steps, and unresolved visual regressions from local SQLite state.",
      inputSchema: {
        runId: z
          .string()
          .optional()
          .describe("Specific runId to inspect (defaults to latest run)"),
        branch: z
          .string()
          .optional()
          .describe("Filter latest run by git branch"),
      },
    },
    async (args) => {
      const dbHandle = openUIGuardDatabase(stateDir);
      try {
        const repo = new UIGuardRepository(dbHandle.db, stateDir);
        const bundle = args.runId
          ? repo.getRunBundle(args.runId)
          : repo.getLatestRunBundle(args.branch);

        if (!bundle) {
          return {
            content: [
              {
                type: "text",
                text: args.runId
                  ? `No UIGuard run found for runId="${args.runId}".`
                  : "No UIGuard verification runs recorded yet. Call verify_ui_proof first.",
              },
            ],
          };
        }

        const diag = formatMcpDiagnostic(bundle, {
          workbenchUrl: `${workbenchBaseUrl}/runs/${encodeURIComponent(bundle.runId)}`,
        });

        return {
          content: [{ type: "text", text: diag.summaryText }],
          structuredContent: diag.structured as unknown as Record<string, unknown>,
        };
      } finally {
        dbHandle.close();
      }
    }
  );

  return server;
}

export async function startUIGuardMcpServer(
  options: McpServerOptions = {}
): Promise<void> {
  const server = createUIGuardMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
