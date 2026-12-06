import { defineCommand } from "citty";
import {
  exportSingleFileHtmlReport,
  getStateDir,
  openUIGuardDatabase,
  UIGuardRepository,
} from "@uiguard/core";

export const exportCommand = defineCommand({
  meta: {
    name: "export",
    description: "Export a run as a self-contained single-file offline HTML report",
  },
  args: {
    runId: {
      type: "positional",
      description: "Run ID to export (defaults to latest run if omitted)",
      required: false,
    },
    out: {
      type: "string",
      alias: ["o"],
      description: "Output HTML file path",
    },
  },
  async run({ args }) {
    const projectRoot = process.cwd();
    const stateDir = getStateDir(projectRoot);
    const handle = openUIGuardDatabase(stateDir);

    try {
      const repo = new UIGuardRepository(handle.db, stateDir);
      const bundle = args.runId
        ? repo.getRunBundle(args.runId)
        : repo.getLatestRunBundle();

      if (!bundle) {
        console.error(
          args.runId
            ? `Error: Run "${args.runId}" not found in ${stateDir}/state.db.`
            : `Error: No verification runs found in ${stateDir}/state.db.`
        );
        process.exitCode = 1;
        return;
      }

      const res = await exportSingleFileHtmlReport({
        stateDir,
        bundle,
        outPath: args.out,
      });

      console.log(
        `Exported offline PR report: ${res.outPath} (${(res.sizeBytes / 1024).toFixed(1)} KB)`
      );
    } finally {
      handle.close();
    }
  },
});
