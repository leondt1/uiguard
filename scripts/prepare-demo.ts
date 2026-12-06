import path from "node:path";
import {
  getStateDir,
  initializeUIGuardRuntime,
  openUIGuardDatabase,
  UIGuardRepository,
  VerificationPipeline,
} from "../packages/core/dist/index.js";

const DEMO_PROJECT_NAME = "NovaCloud SaaS Demo";
const DEMO_TARGET_URL = "http://localhost:5174";
const DEMO_ROUTES = ["/orders", "/billing", "/settings", "/dashboard", "/team"];

async function checkDemoServerReachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  const workspaceRoot = process.cwd();
  const withPrRun = process.argv.includes("--with-pr-run");

  initializeUIGuardRuntime(workspaceRoot);
  const reachable = await checkDemoServerReachable(DEMO_TARGET_URL);
  if (!reachable) {
    console.error(
      `\n[demo:prepare] 无法连接到 NovaCloud 演示应用 (${DEMO_TARGET_URL})。`
    );
    console.error("请先在另一个终端启动演示站点：\n  pnpm dev:demo\n");
    process.exit(1);
  }

  const stateDir = getStateDir(workspaceRoot);
  const dbHandle = openUIGuardDatabase(stateDir);
  let projectId: string;

  try {
    const repo = new UIGuardRepository(dbHandle.db, stateDir);
    const existing = repo
      .listProjects()
      .filter((p) => p.name === DEMO_PROJECT_NAME);
    for (const old of existing) {
      repo.deleteProject(old.id);
      console.log(`[demo:prepare] 已清理旧演示项目: ${old.id}`);
    }

    const created = repo.createProject({
      name: DEMO_PROJECT_NAME,
      description:
        "5 页面高保真 SaaS 控制台演练：覆盖预期改版 (/billing)、意外样式回归 (/settings)、异步竞态最小复现 (/orders)、动态忽略区 (/dashboard) 与 0 费用放行 (/team)",
      mode: "repo",
      targetUrl: DEMO_TARGET_URL,
      repoPath: workspaceRoot,
      sourceDir: "examples/demo-saas-app/src",
      baseRef: "main",
      routes: DEMO_ROUTES,
      viewport: { width: 1280, height: 800 },
      bombadilEnabled: true,
      bombadilTimeLimit: "20s",
    });
    projectId = created.id;
    console.log(`[demo:prepare] 已创建干净演示项目: ${created.name} (${projectId})`);
  } finally {
    dbHandle.close();
  }

  const pipeline = new VerificationPipeline();
  console.log("[demo:prepare] 正在采集 v1-baseline（5 个页面初始视觉基线，0 AI 费用）...");
  const baselineBundle = await pipeline.run({
    projectRoot: workspaceRoot,
    projectId,
    skipBombadil: true,
    extraQuery: { scenario: "v1-baseline" },
    intentOverride: "建立 NovaCloud 控制台 5 个页面的初始基准图（v1-baseline）",
  });
  console.log(
    `[demo:prepare] v1-baseline 基线初始化完成: ${baselineBundle.runId} (${baselineBundle.overallVerdict}, 耗时 ${(baselineBundle.metrics.durationMs / 1000).toFixed(1)}s, AI 费用 $${baselineBundle.metrics.tokens.totalUsd.toFixed(4)})`
  );

  if (withPrRun) {
    console.log(
      "\n[demo:prepare] 正在预跑 v2-pr-candidate（包含预期改版 + 意外样式回归 + 竞态 Bug + 动态噪音 + 0 费用对照组）..."
    );
    const prBundle = await pipeline.run({
      projectRoot: workspaceRoot,
      projectId,
      expectedRoutesOverride: ["/billing"],
      extraQuery: { scenario: "v2-pr-candidate" },
      intentOverride:
        "本次仅预期升级 /billing 定价页视觉（突出 Pro 推荐套餐、增加年付 20% 优惠横幅与按钮高亮），不改动 /settings、/orders、/dashboard、/team 页面。",
    });
    console.log(
      `[demo:prepare] v2-pr-candidate 预跑完成: ${prBundle.runId} (${prBundle.overallVerdict}, 耗时 ${(prBundle.metrics.durationMs / 1000).toFixed(1)}s, AI 费用 $${prBundle.metrics.tokens.totalUsd.toFixed(4)})`
    );
    console.log(
      `  Bombadil: ${prBundle.bombadil.status} (${prBundle.bombadil.violatedProperty ?? "none"}, ${prBundle.bombadil.shrunkSteps.length} minimal steps)`
    );
    for (const d of prBundle.visualDiffs) {
      console.log(
        `  Route ${d.route} [${d.zone}]: ${d.verdict} (diff=${d.diffPercentage.toFixed(2)}%)`
      );
    }
  }

  console.log("\n✅ 演示环境已准备就绪！");
  console.log(`   演示项目入口: http://127.0.0.1:4173/projects/${projectId}`);
  console.log(`   被测应用地址: ${DEMO_TARGET_URL}`);
}

main().catch((err) => {
  console.error("[demo:prepare] 失败:", err);
  process.exit(1);
});
