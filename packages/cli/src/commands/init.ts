import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { defineCommand } from "citty";
import {
  CONFIG_FILENAME,
  createDefaultConfig,
  getStateDir,
  openUIGuardDatabase,
  saveUIGuardConfig,
} from "@uiguard/core";

export const initCommand = defineCommand({
  meta: {
    name: "init",
    description: "Initialize UIGuard (.uiguard.json and .uiguard/state.db) in the current project",
  },
  args: {
    yes: {
      type: "boolean",
      alias: ["y"],
      description: "Skip interactive prompts and use defaults / flags",
      default: false,
    },
    url: {
      type: "string",
      description: "Target frontend URL",
      default: "http://localhost:5173",
    },
    routes: {
      type: "string",
      description: "Comma-separated routes to verify",
      default: "/dashboard,/tasks,/settings",
    },
    base: {
      type: "string",
      description: "Base git ref for diff analysis",
      default: "main",
    },
    sourceDir: {
      type: "string",
      description: "Frontend source directory for dependency-cruiser impact analysis",
    },
  },
  async run({ args }) {
    const projectRoot = process.cwd();
    const stateDir = getStateDir(projectRoot);
    const configPath = path.join(projectRoot, CONFIG_FILENAME);

    let targetUrl = args.url;
    let baseRef = args.base;
    let routesStr = args.routes;
    let sourceDir = args.sourceDir;

    if (!args.yes && process.stdin.isTTY) {
      p.intro("UIGuard — Local-first UI Verification Setup");

      if (fs.existsSync(configPath)) {
        const overwrite = await p.confirm({
          message: `${CONFIG_FILENAME} already exists. Overwrite?`,
          initialValue: false,
        });
        if (p.isCancel(overwrite) || !overwrite) {
          p.cancel("Initialization cancelled.");
          return;
        }
      }

      const urlResp = await p.text({
        message: "Target application URL:",
        initialValue: targetUrl,
      });
      if (p.isCancel(urlResp)) {
        p.cancel("Cancelled.");
        return;
      }
      targetUrl = urlResp;

      const routesResp = await p.text({
        message: "Core routes to verify (comma-separated):",
        initialValue: routesStr,
      });
      if (p.isCancel(routesResp)) {
        p.cancel("Cancelled.");
        return;
      }
      routesStr = routesResp;

      const baseResp = await p.text({
        message: "Git base branch / ref:",
        initialValue: baseRef,
      });
      if (p.isCancel(baseResp)) {
        p.cancel("Cancelled.");
        return;
      }
      baseRef = baseResp;
    }

    const routes = routesStr
      .split(",")
      .map((r) => r.trim())
      .filter(Boolean);

    // Auto-detect sourceDir if not passed
    if (!sourceDir) {
      if (fs.existsSync(path.join(projectRoot, "src"))) {
        sourceDir = "src";
      } else if (fs.existsSync(path.join(projectRoot, "examples/target-app/src"))) {
        sourceDir = "examples/target-app/src";
      }
    }

    const cfg = createDefaultConfig({
      targetUrl,
      baseRef,
      routes,
      ...(sourceDir ? { sourceDir } : {}),
    });

    const writtenPath = await saveUIGuardConfig(projectRoot, cfg);
    const dbHandle = openUIGuardDatabase(stateDir);
    dbHandle.close();

    if (!args.yes && process.stdin.isTTY) {
      p.outro(`Initialized ${writtenPath} and ${stateDir}/state.db`);
    } else {
      console.log(`Initialized ${writtenPath}`);
      console.log(`SQLite state initialized at ${path.join(stateDir, "state.db")}`);
    }
  },
});
