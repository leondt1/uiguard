import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { openUIGuardDatabase, UIGuardRepository } from "../packages/core/dist/index.js";

const WORKSPACE_PLACEHOLDER = "__UIGUARD_WORKSPACE_ROOT__";
const DEFAULT_ARCHIVE = "backups/uiguard-state-seed.tar.gz";

function timestampTag(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
    "_",
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0"),
    String(d.getSeconds()).padStart(2, "0"),
  ].join("");
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const force = args.includes("--force");
  const archiveArg = args.find((a) => !a.startsWith("--"));

  const workspaceRoot = path.resolve(process.cwd());
  const archivePath = path.resolve(workspaceRoot, archiveArg ?? DEFAULT_ARCHIVE);
  const stateDir = path.join(workspaceRoot, ".uiguard");

  if (!fs.existsSync(archivePath)) {
    console.error(`[state:import] 找不到数据包：${archivePath}`);
    console.error("请先在源电脑执行 `pnpm state:export`，或传入数据包路径：`pnpm state:import -- /path/to/archive.tar.gz`");
    process.exit(1);
  }

  if (fs.existsSync(stateDir)) {
    if (force) {
      await fsp.rm(stateDir, { recursive: true, force: true });
      console.log("[state:import] 已按 --force 清理旧 .uiguard 目录");
    } else {
      const backupDir = path.join(workspaceRoot, `.uiguard.bak-${timestampTag()}`);
      await fsp.rename(stateDir, backupDir);
      console.log(
        `[state:import] 检测到本机已有 .uiguard 目录，已自动备份至：${path.basename(backupDir)}`
      );
    }
  }

  await fsp.mkdir(stateDir, { recursive: true });
  execFileSync("tar", ["-xzf", archivePath, "-C", stateDir], {
    stdio: "inherit",
  });

  // Rewrite portable workspace placeholder (or old repo root) to current machine's workspace root
  const manifestPath = path.join(stateDir, "manifest.json");
  let manifestPlaceholder = WORKSPACE_PLACEHOLDER;
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(await fsp.readFile(manifestPath, "utf8")) as {
        workspacePlaceholder?: string;
      };
      if (parsed.workspacePlaceholder) {
        manifestPlaceholder = parsed.workspacePlaceholder;
      }
    } catch {
      // keep default
    }
  }

  const handle = openUIGuardDatabase(stateDir);
  try {
    const rows = handle.sqlite
      .prepare("SELECT id, name, mode, repo_path FROM projects")
      .all() as Array<{
      id: string;
      name: string;
      mode: string;
      repo_path: string | null;
    }>;

    const updateRepoPath = handle.sqlite.prepare(
      "UPDATE projects SET repo_path = ? WHERE id = ?"
    );
    let rewrittenCount = 0;
    for (const row of rows) {
      if (
        row.mode === "repo" &&
        (row.repo_path === manifestPlaceholder ||
          row.repo_path === WORKSPACE_PLACEHOLDER ||
          (row.repo_path && !fs.existsSync(row.repo_path)))
      ) {
        updateRepoPath.run(workspaceRoot, row.id);
        rewrittenCount += 1;
      }
    }

    const repo = new UIGuardRepository(handle.db, stateDir);
    const projects = repo.listProjectsWithStats();
    const totalRuns = repo.listRuns(undefined, 1000).length;
    const totalBaselines = repo.listBaselines().length;
    const totalIgnores = repo.listIgnoreRegions().length;
    const totalMemories = repo.listHitlDecisions().length;

    console.log("\n✅ UIGuard 本地数据已成功导入到当前电脑！");
    console.log(`   数据目录: ${stateDir}`);
    console.log(
      `   已恢复: ${projects.length} 个项目 / ${totalRuns} 条测试记录 / ${totalBaselines} 张基准图 / ${totalIgnores} 个忽略区 / ${totalMemories} 条人工复核记忆`
    );
    if (rewrittenCount > 0) {
      console.log(
        `   路径适配: 已自动将 ${rewrittenCount} 个仓库项目的本地路径更新为 ${workspaceRoot}`
      );
    }
    console.log("\n已导入的项目清单：");
    for (const p of projects) {
      console.log(
        `   - ${p.name} (${p.mode === "url_only" ? "纯网址黑盒" : "代码仓库"}) · ${p.stats.runCount} 次运行 · ${p.stats.baselineCount} 张基准图`
      );
    }
    console.log("\n下一步启动命令：");
    console.log("   1. 配置环境变量: cp .env.example .env（填入 OPENAI_API_KEY）");
    console.log("   2. 启动演示站点: pnpm dev:demo");
    console.log("   3. 启动工作台:   node packages/cli/dist/index.js serve --port 4173");
  } finally {
    handle.close();
  }
}

main().catch((err) => {
  console.error("[state:import] 导入失败:", err);
  process.exit(1);
});
