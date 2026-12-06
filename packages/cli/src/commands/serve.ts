import { defineCommand } from "citty";
import { initializeUIGuardRuntime } from "@uiguard/core";
import { startWorkbenchServer } from "../server/app.js";

export const serveCommand = defineCommand({
  meta: {
    name: "serve",
    description: "Start the local Hono API + SSE + 10-second Web Workbench server",
  },
  args: {
    port: {
      type: "string",
      alias: ["p"],
      description: "Port to listen on",
      default: "4173",
    },
    host: {
      type: "string",
      description: "Host to bind",
      default: "127.0.0.1",
    },
    run: {
      type: "string",
      description: "Optional runId to display in the printed URL",
    },
  },
  async run({ args }) {
    const projectRoot = process.cwd();
    initializeUIGuardRuntime(projectRoot);
    const port = Number.parseInt(args.port, 10) || 4173;

    const srv = await startWorkbenchServer({
      projectRoot,
      host: args.host,
      port,
    });

    const targetUrl = args.run
      ? `${srv.url}/runs/${encodeURIComponent(args.run)}`
      : srv.url;
    console.log(`UIGuard Workbench listening at ${targetUrl}`);
    console.log(`State directory: ${srv.stateDir}`);

    await new Promise<void>((resolve) => {
      const shutdown = async () => {
        await srv.close().catch(() => {});
        resolve();
      };
      process.once("SIGINT", () => void shutdown());
      process.once("SIGTERM", () => void shutdown());
    });
  },
});
