import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import {
  formatMcpDiagnostic,
  initializeUIGuardRuntime,
  PipelineEventBus,
  VerificationPipeline,
} from "@uiguard/core";
import { startWorkbenchServer } from "../server/app.js";

export const runCommand = defineCommand({
  meta: {
    name: "run",
    description: "Run UIGuard 5-stage verification pipeline against current changes",
  },
  args: {
    url: {
      type: "string",
      description: "Override targetUrl from .uiguard.json",
    },
    routes: {
      type: "string",
      description: "Comma-separated route list override",
    },
    base: {
      type: "string",
      description: "Override git baseRef",
    },
    scenario: {
      type: "string",
      description: "Append ?scenario=<name> query parameter for target app testing",
    },
    expected: {
      type: "string",
      description: "Comma-separated routes marked as expected changes",
    },
    changed: {
      type: "string",
      description: "Comma-separated changed file paths override",
    },
    intent: {
      type: "string",
      description: "Override git intent summary",
    },
    mode: {
      type: "string",
      description: "Verification mode: quick | full",
      default: "full",
    },
    skipBombadil: {
      type: "boolean",
      description: "Skip Bombadil exploration track",
      default: false,
    },
    headed: {
      type: "boolean",
      description: "Launch real visible Chrome browser windows during exploration and capture",
      default: false,
    },
    serve: {
      type: "boolean",
      description: "Keep local Hono + Web workbench running after verification",
      default: false,
    },
    port: {
      type: "string",
      description: "Workbench server port when --serve is set",
      default: "4173",
    },
    json: {
      type: "boolean",
      description: "Output machine-readable ProofBundle JSON",
      default: false,
    },
    failOnRegression: {
      type: "boolean",
      description: "Exit with code 2 when regression or violation is detected",
      default: false,
    },
  },
  async run({ args }) {
    const projectRoot = process.cwd();
    initializeUIGuardRuntime(projectRoot);

    const bus = new PipelineEventBus();
    const pipeline = new VerificationPipeline(bus);

    const routesOverride = args.routes
      ? args.routes
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const expectedRoutesOverride = args.expected
      ? args.expected
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const changedFilesOverride = args.changed
      ? args.changed
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    if (!args.json) {
      p.intro("UIGuard Verification Pipeline");
      bus.onEvent((evt) => {
        if (evt.type === "stage_started") {
          p.log.step(`[Stage ${evt.stage}] ${evt.name} — ${evt.message}`);
        } else if (evt.type === "stage_completed") {
          p.log.success(
            `[Stage ${evt.stage}] ${evt.summary} (${(evt.durationMs / 1000).toFixed(2)}s, $${evt.costUsd.toFixed(4)})`
          );
        } else if (evt.type === "agent_event" && evt.kind === "tool_start") {
          p.log.info(`  ↳ pi-agent tool: ${evt.toolName}`);
        } else if (evt.type === "bombadil_progress") {
          p.log.info(`  ↳ Bombadil: ${evt.message}`);
        }
      });
    }

    const bundle = await pipeline.run({
      projectRoot,
      targetUrlOverride: args.url,
      routesOverride,
      baseRefOverride: args.base,
      expectedRoutesOverride,
      changedFilesOverride,
      intentOverride: args.intent,
      extraQuery: args.scenario ? { scenario: args.scenario } : undefined,
      mode: args.mode === "quick" ? "quick" : "full",
      skipBombadil: args.skipBombadil,
      headed: args.headed,
      eventBus: bus,
    });

    if (args.json) {
      console.log(JSON.stringify(bundle, null, 2));
    } else {
      const diag = formatMcpDiagnostic(bundle);
      p.note(diag.summaryText, `Run ${bundle.runId} · ${bundle.overallVerdict}`);
      if (!args.serve) {
        p.outro(
          `Inspect visually: uiguard serve --run ${bundle.runId} | Export PR HTML: uiguard export ${bundle.runId}`
        );
      }
    }

    if (args.serve) {
      const port = Number.parseInt(args.port, 10) || 4173;
      const srv = await startWorkbenchServer({
        projectRoot,
        port,
        eventBus: bus,
      });
      console.log(`UIGuard Workbench running at ${srv.url}/runs/${bundle.runId}`);
      await new Promise<void>((resolve) => {
        const stop = async () => {
          await srv.close().catch(() => {});
          resolve();
        };
        process.once("SIGINT", () => void stop());
        process.once("SIGTERM", () => void stop());
      });
      return;
    }

    if (bundle.overallVerdict === "ENV_ERROR") {
      process.exitCode = 1;
    } else if (
      args.failOnRegression &&
      bundle.overallVerdict === "REGRESSION_DETECTED"
    ) {
      process.exitCode = 2;
    }
  },
});
