#!/usr/bin/env node
import { defineCommand, runMain } from "citty";
import { exportCommand } from "./commands/export.js";
import { initCommand } from "./commands/init.js";
import { mcpCommand } from "./commands/mcp.js";
import { runCommand } from "./commands/run.js";
import { serveCommand } from "./commands/serve.js";

const main = defineCommand({
  meta: {
    name: "uiguard",
    version: "0.1.0",
    description: "Local-first UI Verification & Regression Guard for AI Coding",
  },
  subCommands: {
    init: initCommand,
    run: runCommand,
    serve: serveCommand,
    export: exportCommand,
    mcp: mcpCommand,
  },
});

runMain(main);
