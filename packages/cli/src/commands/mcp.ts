import { defineCommand } from "citty";
import { startUIGuardMcpServer } from "../mcp/server.js";

export const mcpCommand = defineCommand({
  meta: {
    name: "mcp",
    description: "Start UIGuard MCP stdio server (exposes verify_ui_proof & get_proof_summary)",
  },
  args: {
    workbenchUrl: {
      type: "string",
      description: "Base URL of local workbench referenced in diagnostic links",
      default: "http://127.0.0.1:4173",
    },
  },
  async run({ args }) {
    await startUIGuardMcpServer({
      projectRoot: process.cwd(),
      workbenchBaseUrl: args.workbenchUrl,
    });
  },
});
