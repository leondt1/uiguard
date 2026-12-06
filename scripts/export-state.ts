import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { openUIGuardDatabase, UIGuardRepository } from "../packages/core/dist/index.js";

const WORKSPACE_PLACEHOLDER = "__UIGUARD_WORKSPACE_ROOT__";
const DEFAULT_ARCHIVE = "backups/uiguard-state-seed.tar.gz";

async function copyDirFiltered(
  srcDir: string,
  destDir: string,
  shouldInclude: (relPath: string, entry: fs.Dirent) => boolean,
  relPrefix = ""
): Promise<number> {
  if (!fs.existsSync(srcDir)) return 0;
  let copied = 0;
  const entries = await fsp.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (!shouldInclude(rel, entry)) continue;
    const src = path.join(srcDir, entry.name);
    const dst = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await fsp.mkdir(dst, { recursive: true });
      copied += await copyDirFiltered(src, dst, shouldInclude, rel);
    } else if (entry.isFile()) {
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.copyFile(src, dst);
      copied += 1;
    }
  }
  return copied;
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const includeAuth = args.includes("--include-auth");
  const targetArg = args.find((a) => !a.startsWith("--"));

  const workspaceRoot = path.resolve(process.cwd());
  const stateDir = path.join(workspaceRoot, ".uiguard");
  const dbPath = path.join(stateDir, "state.db");
  const outArchive = path.resolve(workspaceRoot, targetArg ?? DEFAULT_ARCHIVE);

  if (!fs.existsSync(dbPath)) {
    console.error(`[state:export] 未找到本地数据库：${dbPath}`);
    process.exit(1);
  }

  const stagingDir = await fsp.mkdtemp(path.join(os.tmpdir(), "uiguard-export-"));
  try {
    const stagedDbPath = path.join(stagingDir, "state.db");
    const liveHandle = openUIGuardDatabase(stateDir);
    let activeRunIds: string[] = [];
    let stats = {
      projects: 0,
      runs: 0,
      baselines: 0,
      ignoreRegions: 0,
      hitlDecisions: 0,
    };

    try {
      const repo = new UIGuardRepository(liveHandle.db, stateDir);
      const projects = repo.listProjects();
      const runs = repo.listRuns(undefined, 1000);
      const baselines = repo.listBaselines();
      const ignores = repo.listIgnoreRegions();
      const decisions = repo.listHitlDecisions();

      activeRunIds = runs.map((r) => r.id);
      stats = {
        projects: projects.length,
        runs: runs.length,
        baselines: baselines.length,
        ignoreRegions: ignores.length,
        hitlDecisions: decisions.length,
      };

      // Atomic online SQLite backup (safe even when `uiguard serve` is running)
      await liveHandle.sqlite.backup(stagedDbPath);
    } finally {
      liveHandle.close();
    }

    // Sanitize staged DB copy: replace machine-specific workspace path & scrub auth by default
    const stagedHandle = openUIGuardDatabase(stagingDir);
    try {
      const rows = stagedHandle.sqlite
        .prepare("SELECT id, repo_path FROM projects")
        .all() as Array<{ id: string; repo_path: string | null }>;

      const updateRepoPath = stagedHandle.sqlite.prepare(
        "UPDATE projects SET repo_path = ? WHERE id = ?"
      );
      for (const row of rows) {
        if (row.repo_path && path.resolve(row.repo_path) === workspaceRoot) {
          updateRepoPath.run(WORKSPACE_PLACEHOLDER, row.id);
        }
      }

      if (!includeAuth) {
        stagedHandle.sqlite
          .prepare('UPDATE projects SET auth_json = ?')
          .run(JSON.stringify({ headers: {}, cookies: [] }));
      }

      stagedHandle.sqlite.pragma("wal_checkpoint(TRUNCATE)");
      stagedHandle.sqlite.exec("VACUUM");
    } finally {
      stagedHandle.close();
    }

    // Remove WAL/SHM sidecar files after checkpoint + close
    await fsp.rm(`${stagedDbPath}-wal`, { force: true });
    await fsp.rm(`${stagedDbPath}-shm`, { force: true });

    // Copy active baselines
    const baselineFiles = await copyDirFiltered(
      path.join(stateDir, "baselines"),
      path.join(stagingDir, "baselines"),
      (_rel, entry) => entry.isDirectory() || /\.(png|jpe?g|webp)$/i.test(entry.name)
    );

    // Copy generated specs (exclude tsconfig.json which contains machine-specific paths)
    const specFiles = await copyDirFiltered(
      path.join(stateDir, "specs"),
      path.join(stagingDir, "specs"),
      (_rel, entry) => entry.isFile() && entry.name.endsWith(".ts")
    );

    // Copy active runs (proof-bundle.json + visual/ + trace-screens/, excluding huge *.trace & live-screens/)
    let runAssetFiles = 0;
    for (const runId of activeRunIds) {
      const srcRun = path.join(stateDir, "runs", runId);
      if (!fs.existsSync(srcRun)) continue;
      const dstRun = path.join(stagingDir, "runs", runId);
      runAssetFiles += await copyDirFiltered(srcRun, dstRun, (rel, entry) => {
        if (entry.isDirectory()) {
          return entry.name === "visual" || entry.name === "trace-screens" || rel.startsWith("visual/");
        }
        if (entry.name.endsWith(".trace") || entry.name.endsWith(".log")) return false;
        if (rel.startsWith("live-screens/")) return false;
        return (
          entry.name === "proof-bundle.json" ||
          /\.(png|jpe?g|webp)$/i.test(entry.name)
        );
      });
    }

    const manifest = {
      schemaVersion: "1.0",
      exportedAt: new Date().toISOString(),
      workspacePlaceholder: WORKSPACE_PLACEHOLDER,
      authScrubbed: !includeAuth,
      stats,
      files: {
        baselineFiles,
        specFiles,
        runAssetFiles,
      },
    };
    await fsp.writeFile(
      path.join(stagingDir, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      "utf8"
    );

    await fsp.mkdir(path.dirname(outArchive), { recursive: true });
    execFileSync("tar", ["-czf", outArchive, "-C", stagingDir, "."], {
      stdio: "inherit",
    });

    const stat = await fsp.stat(outArchive);
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
    console.log("\n✅ 本地 UIGuard 数据已整理并打包完成！");
    console.log(`   输出文件: ${path.relative(workspaceRoot, outArchive)} (${sizeMb} MB)`);
    console.log(
      `   包含数据: ${stats.projects} 个项目 / ${stats.runs} 条测试记录 / ${stats.baselines} 张基准图 / ${stats.ignoreRegions} 个忽略区 / ${stats.hitlDecisions} 条人工复核记忆`
    );
    console.log(
      `   已自动剔除原始 .trace 大文件与临时帧缓存，并脱敏本机路径${includeAuth ? "" : "与鉴权头"}。`
    );
  } finally {
    await fsp.rm(stagingDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[state:export] 导出失败:", err);
  process.exit(1);
});
