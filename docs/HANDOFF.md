# UIGuard MVP Handoff & Execution Spec

## 1. 已定型产品形态与命名
- **项目名 / CLI**：`UIGuard` / `uiguard`（本地状态目录 `.uiguard/`，配置文件 `.uiguard.json`）
- **一句话工作流**：读取 `git diff` 理解改动意图 → AI 自动生成并纠错 Bombadil 测试规则 → 零 Token 本地探索缩减复现路径 & 视觉像素对比 → AI 结合改动意图看图甄别“预期改动”与“意外回归” → 给人类 **10 秒工作台验收**，或通过 **MCP 自动回传给 Coding Agent 修完重验**。
- **视觉设计基调**：Linear / Vercel (Geist) 极简开发工具风，高保真交互原型见 `docs/workbench_ui_prototype.html`，完整架构设计见 `docs/technical_design.md`（文中旧名 `proof-workbench` 统一落地为 `uiguard`）。

## 2. Step 0 已验证通过的技术基座与关键踩坑记录
1. **Pi SDK 已升级并实测跑通最新维护包**：
   - 使用 `@earendil-works/pi-ai@1.8.0`、`@earendil-works/pi-agent-core@1.8.0`、`@earendil-works/pi-schema@1.8.0`（不再使用已废弃的 `@mariozechner/pi-*`）。
   - 默认模型已配置为 OpenAI **`gpt-6.2-sol`**（支持 `text + image` 多模态与内置费用统计），API Key 已安全放入 `.env`（gitignored）。
   - **重要网络细节**：本机存在本地代理（`HTTPS_PROXY`），Node 24 运行时需开启 `NODE_USE_ENV_PROXY=1`（或在 `@uiguard/core` 初始化时通过 `undici` `EnvHttpProxyAgent` / `NODE_USE_ENV_PROXY` 兼容代理），已实测 `gpt-6.2-sol` 实时返回 `UIGUARD_OK`。
2. **Bombadil (`@antithesishq/bombadil@0.8.1`) 实测要点**：
   - 已在 `examples/target-app` 上跑通 `test`（exitCode 2，55 步）→ `shrink`（exitCode 0，自动缩减至 3 步）→ `trace --screenshots --json`（提取 3 张 JPEG 截图 + NDJSON 状态）。
   - **必守细节**：`--output-path` 必须是单文件路径（不能是目录）并带 `--output-path-overwrite`；`bombadil browser shrink` 必须传与 `test` 相同的 `--width`/`--height` 视口参数；若某次 `shrink` 校验失败（exitCode 1），优雅降级使用原始 trace 并标记 `shrinkFallback`。
3. **视觉对比 (`playwright` + `odiff-bin@4.5.0` + `sharp`)**：
   - Playwright 直接使用 `chromium.launch({ channel: "chrome", headless: true })` 复用本机 Google Chrome。
   - `odiff-bin` 结合 `captureDiffLines: true` + `sharp` 裁切出紧凑差异图（~25KB），大幅降低多模态 Token 成本。

## 3. MVP 交付范围与严格验收标准（DoD）
目标：端到端完整实现 **Phase 1 + Phase 2 + Phase 3 核心闭环**，直到全部构建、测试与端到端实测通过：

1. **核心引擎 (`packages/core`)**：
   - 本地持久化层（SQLite + Drizzle ORM，`.uiguard/state.db`）：`runs`、`visual_baselines`、`hitl_decisions`、`ignore_regions` 表及仓储层。
   - 5 阶段确定性验证管道（`VerificationPipeline`）+ 实时事件总线（支持 SSE 推送）：
     - Phase 1：`simple-git` + `dependency-cruiser` 变更影响面分析与路由分区（含全局样式修改触发全路由保护）。
     - Phase 2：`pi-agent-core` 受控规则生成与纠错循环（最多 3 次 `tsc` / 冒烟纠错熔断，失败降级 Bombadil 默认规则）。
     - Phase 3：零 Token 并行执行（Bombadil `test -> shrink -> trace` + Playwright 基线/新版截图 + `odiff-bin` + `sharp` 差异块裁切）。
     - Phase 4：`pi-ai` (`gpt-6.2-sol`) 分级多模态看图甄别（无差异 0 Token 放行；有差异块带 `ImageContent` 强结构化输出 `EXPECTED_CHANGE` / `BREAKING_REGRESSION` / `NEEDS_REVIEW` + 精确聚合 Token 费用）。
     - Phase 5：写入 SQLite + 生成 `proof-bundle.json`。
   - 离线单文件 HTML 报告生成器 + 精简 MCP 诊断格式化器。
2. **CLI、本地服务与 MCP (`packages/cli`)**：
   - `uiguard init` / `uiguard run` / `uiguard serve` / `uiguard export <runId>` / `uiguard mcp`。
   - Hono 本地服务（REST API + SSE 实时事件流 + 安全静态资产托管 + HITL 决策接口写入 SQLite 并更新基线/忽略区）。
   - 标准 MCP stdio Server（`@modelcontextprotocol/sdk`），暴露 `verify_ui_proof` 与 `get_proof_summary`。
3. **高质感 10 秒 Web 工作台 (`packages/web`)**：
   - 严格按照 `docs/workbench_ui_prototype.html` 的 Linear / Vercel 极简开发工具风，用 React + Tailwind + `lucide-react` + `react-compare-slider` 实现真实联调版（支持深浅主题、顶部 10 秒结论卡 + 实时 SSE 进度、意图分区视觉 Diff 卷帘/红框/并排对比 + HITL 按钮、Bombadil 最小复现时间轴播放器 + 键盘快捷键、Agent 5 阶段轨迹与 Spec 预览），并配置 `vite-plugin-singlefile` 离线单文件构建模式。
4. **端到端实测验证**：
   - 在 `examples/target-app`（含 `baseline`、`race-bug`、`style-regression`、`valid-redesign` 场景及真实 git diff 验证）上完整跑通 `uiguard run`（含真实 `gpt-6.2-sol` 多模态甄别）、验证 Web 工作台打开正常、验证 HITL 批准新基线后重跑转绿、验证单文件 HTML 导出、验证 `uiguard mcp` 工具调用返回精简结构化诊断、确保 `pnpm typecheck` / `pnpm build` / 单元测试全绿。
