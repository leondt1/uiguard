# Proof Workbench 整体技术方案设计

> [!NOTE]
> 本文档对应已确认的产品形态与工作流：**Local-first（本地优先）的开源前端验证 Agent 工具包**，采用全 TypeScript 技术栈，以 **`pi` (`@mariozechner/pi-ai` + `@mariozechner/pi-agent-core`)** 为 Agent 内核，最大化复用业界成熟开源组件，交付「10 秒本地 Web 工作台 + 单文件 HTML 报告 + 标准 MCP 闭环」。

---

## 一、核心设计原则与工作流

### 1. 一句话工作流
读取 `git diff` 理解改动意图 → AI **自动生成并纠错** Bombadil 测试规则 → **零 Token** 本地探索缩减复现路径 & 视觉像素对比 → AI 结合改动意图**看图甄别**“预期改动”与“意外回归” → 给人类 **10 秒工作台验收**，或通过 **MCP 自动回传给 Coding Agent 修完重验**。

### 2. 四条工程架构红线
1. **外层确定性管道 + 内层受控 Agent（绝不做失控的纯 ReAct）**：主流程由 TypeScript 状态机严格编排，只在“理解变更/生成纠错规则”和“多模态智能判定”两个环节调用 LLM，从根源避免 Agent 漏跑路由、忘记 `shrink` 或无限循环烧 Token。
2. **AI 在外围，确定性内核零 Token**：高频交互探索、最小复现缩减、全页截图和像素差异定位全部由本地确定性引擎（Bombadil / Playwright / odiff / sharp）完成。
3. **工具上下文与 UI 资产解耦**：利用 `pi-agent-core` 中 `AgentTool` 返回值天然分离 `content`（给 LLM 看）与 `details`（给 UI / 日志用）的特性，绝不把大体积截图路径、原始 DOM 树塞进 LLM 上下文。
4. **零云端依赖、单目录本地状态**：不依赖外部数据库或 SaaS 账号；所有运行记录、视觉基线、复现 Trace、人类确认记忆全部收敛在项目根目录下的 `.proof-workbench/`。

---

## 二、整体系统架构

```mermaid
flowchart TD
    subgraph Entry["入口层 (一体两面)"]
        CLI["CLI: proof-workbench run / export\n(citty + @clack/prompts)"]
        MCP["MCP Server: verify_ui_proof\n(@modelcontextprotocol/sdk)"]
    end

    subgraph Orchestrator["核心编排层 (packages/core)"]
        SM["确定性主控管道 (VerificationPipeline)\n控制阶段流转 / 并发 / 超时 / 熔断"]
        BUS["实时事件总线 (EventEmitter -> SSE)"]
        AG1["规则生成与纠错 Agent\n(@mariozechner/pi-agent-core)"]
        TR["分级多模态智能判定器\n(@mariozechner/pi-ai + ImageContent)"]
        FIN["Token & 费用聚合器\n(消费 pi-ai usage 账单)"]
    end

    subgraph Deterministic["零 Token 确定性执行层"]
        GIT["变更与影响面分析\n(simple-git + dependency-cruiser)"]
        BOMB["行为探索与缩减\n(@antithesishq/bombadil\ntest -> shrink -> trace)"]
        VIS["视觉基线采集与差异裁切\n(Playwright + odiff-bin + sharp)"]
    end

    subgraph Storage["本地持久化层 (.proof-workbench/)"]
        DB[("SQLite + Drizzle ORM\nruns / baselines / hitl_decisions / ignore_regions")]
        FS["本地资产目录\nbaselines/*.png | runs/<id>/trace & diffs"]
    end

    subgraph UI["人类 10 秒验收层"]
        HONO["本地服务 (Hono)\nREST API + SSE 实时流 + 静态资源"]
        WEB["Web 工作台 (Vite + React + shadcn/ui)\n结论卡 / 复现时间轴 / 卷帘 Diff / HITL"]
        HTML["单文件离线 HTML 报告\n(vite-plugin-singlefile 注入 ProofBundle)"]
    end

    CLI --> SM
    MCP --> SM
    SM --> GIT
    SM --> AG1
    AG1 -->|"生成/纠错 TS Spec (上限3次)"| BOMB
    SM -->|"并行执行 (零 Token)"| BOMB
    SM -->|"并行执行 (零 Token)"| VIS
    BOMB -->|"shrunk trace + screenshots"| TR
    VIS -->|"diff 裁切块 + boundingBox"| TR
    GIT -->|"diff 意图与路由分区"| TR
    AG1 --> FIN
    TR --> FIN
    SM --> BUS
    TR --> DB
    BOMB --> FS
    VIS --> FS
    DB --> HONO
    FS --> HONO
    BUS --> HONO
    HONO --> WEB
    DB --> HTML
    FS --> HTML
    TR -->|"精简结构化诊断 (无大图)"| MCP
```

---

## 三、Monorepo 工程结构与开源技术栈清单

### 1. 推荐目录结构（`pnpm workspace`）

```text
proof-workbench/
├── pnpm-workspace.yaml
├── package.json
├── packages/
│   ├── core/                    # 核心引擎（无 UI / 无 CLI 耦合，可独立测试）
│   │   ├── src/
│   │   │   ├── schema/          # TypeBox 数据契约（ProofBundle, Config, Events）
│   │   │   ├── pipeline/        # 确定性主控状态机（5 阶段编排）
│   │   │   ├── agents/          # pi-agent-core 规则纠错 Agent & pi-ai 多模态判定器
│   │   │   ├── analyzers/       # simple-git + dependency-cruiser 变更影响面分析
│   │   │   ├── runners/         # Bombadil CLI 包装器 & Playwright + odiff + sharp 视觉引擎
│   │   │   ├── storage/         # Drizzle ORM Schema & SQLite Repository
│   │   │   └── reporter/        # 单文件 HTML 报告生成器 & MCP 摘要格式化器
│   ├── cli/                     # CLI 入口 + Hono 本地服务 + MCP Server
│   │   ├── src/
│   │   │   ├── commands/        # run / init / baseline / export / mcp
│   │   │   ├── server/          # Hono API + SSE + 静态托管 packages/web 产物
│   │   │   └── mcp/             # @modelcontextprotocol/sdk stdio server
│   └── web/                     # Vite + React 10 秒工作台（同时兼任单文件 HTML 模板）
│       ├── src/
│       │   ├── components/
│       │   │   ├── ExecutiveSummaryCard.tsx
│       │   │   ├── ShrunkTracePlayer.tsx
│       │   │   ├── IntentDiffViewer.tsx
│       │   │   └── LiveAgentTimeline.tsx
│       └── vite.config.ts       # 支持正常 SPA 构建 + singlefile 报告构建双模式
├── examples/
│   └── target-app/              # 靶子前端项目（React + Vite，预埋 3 类验证分支）
└── evals/                       # promptfoo 评测配置与 20 个回归/改版基准集
```

### 2. 成熟开源技术栈选型表

| 模块 | 开源包名 | 职责与选型理由 |
| :--- | :--- | :--- |
| **LLM 统一接入 & 计费** | `@mariozechner/pi-ai` | 统一多模型（Claude / OpenAI / Gemini / DeepSeek / 本地 Ollama），原生支持 `ImageContent` 多模态输入、流式输出与模型费率/Token 成本统计。 |
| **Agent 循环引擎** | `@mariozechner/pi-agent-core` | 极简事件驱动 `Agent` 循环，原生 TypeBox 工具校验、`onUpdate` 进度回传、`details` 元数据隔离与 `subscribe` 事件订阅。 |
| **Schema 与类型校验** | `@sinclair/typebox`（经 `pi-ai` 导出）+ `@sinclair/typebox/value` | 前后端、Agent 工具入参、结构化输出校验、ProofBundle 契约完全统一，零多余转换层。 |
| **属性探索 & 路径缩减** | `@antithesishq/bombadil` | TS 原生 LTL 不变量；自带 `browser test`（退出码 `0/1/2`）、`browser shrink --headless --parallelism` 与 `trace --screenshots --json`。 |
| **截图 & 像素级 Diff** | `playwright`、`odiff-bin`、`sharp` | Playwright 采基准/新版全页截图与日志；`odiff-bin`（Zig SIMD）原生支持 `ignoreRegions` 及 `captureDiffLines`/`captureDiffCols` 算出差异边界框；`sharp` 精准裁切差异块送视觉模型。 |
| **Git & 依赖影响分析** | `simple-git`、`dependency-cruiser` | 解析分支 diff 并通过静态依赖图将改动文件反推到受影响路由组件，避免手写 AST 递归。 |
| **本地服务 & 协议层** | `hono`、`@hono/node-server`、`@modelcontextprotocol/sdk` | 极轻本地 HTTP/SSE 服务；MCP stdio Server 暴露标准工具给 Claude Code / Cursor / Codex。 |
| **CLI 体验** | `citty`、`@clack/prompts`、`execa` | 简洁子命令路由、高质感终端交互与安全的子进程超时/回收控制。 |
| **Web 工作台 UI** | `vite`、`react`、`tailwindcss`、`shadcn/ui`、`react-compare-slider`、`vite-plugin-singlefile` | 轻量化本地包体、Linear 级交互质感、开箱即用卷帘对比器，且一套代码复用生成离线单文件 PR 报告。 |
| **本地持久化** | `better-sqlite3`、`drizzle-orm` | 零配置单文件 `.proof-workbench/state.db`，强类型迁移与查询。 |
| **Eval 评测基准** | `promptfoo` | 开源 TS 评测框架，跑 20 Case 回归/改版基准集，自动化对比误报率、漏报率与 Token 成本。 |

---

## 四、核心流水线详细设计（5 阶段状态机）

主控管道 `VerificationPipeline` 负责驱动一次完整的验证运行（`Run`），任何单步失败都会记录到 SQLite Checkpoint，保证状态可追溯、子进程必回收。

### 阶段 1：变更感知与路由分区（零 Token + 轻量规划）
1. **静态分析（确定性）**：
   - `simple-git` 提取 `baseRef..HEAD`（含未提交工作区变更）的 diff 摘要与修改文件列表。
   - `dependency-cruiser` 构建 `src/` 模块依赖反向索引，从修改的组件/样式文件反推触达的路由页面。
   - **样式/全局文件保护机制**：若检测到修改了全局 CSS、Tailwind 主题配置、公共 Layout 或全局 Store，自动标记 `globalImpact = true`，将所有已配置的核心路由纳入防回归抽检清单，防止静态映射漏判。
2. **产出 `VerificationPlan`**：
   - `expectedChangeRoutes`：本次 PR 明确打算改动的页面及改动意图摘要。
   - `regressionGuardRoutes`：本次**不该被误伤**的非迭代核心路由（优先保护清单）。
   - `targetInvariants`：需要 Bombadil 校验的行为不变量列表（默认启用无未捕获异常、无 5xx、无白屏/死链 + 针对本次改动的业务不变量）。

### 阶段 2：Bombadil 规则自动生成与纠错（`pi-agent-core` 受控循环）
这是**第一个 AI 介入点**，使用 `@mariozechner/pi-agent-core` 的 `Agent` 实例，挂载 3 个极简工具：

| 工具名 | 职责 | 返回给 LLM (`content`) | 仅给 UI (`details`) |
| :--- | :--- | :--- | :--- |
| `read_project_context` | 读取路由源码、现有 `.proof-workbench/specs/` 规则与历史误报记忆 | 精简代码片段与规则摘要 | 完整文件路径与行号 |
| `write_and_typecheck_spec` | 写入生成的 `spec.ts` 并运行 `tsc --noEmit` 检查类型与 API 正确性 | 通过信号，或精准的 TS 编译报错行 | 完整 Spec 源码 |
| `smoke_run_bombadil` | 对生成规则跑 5 秒极速冒烟测试（`bombadil browser test --time-limit 5s`） | 退出码（`0`/`1`/`2`）与启动报错（如选择器失效、提取器异常） | 冒烟日志路径 |

- **硬性熔断控制**：在管道层和工具计数中强制限制**最多 3 次编译/冒烟纠错**。如果 3 次后仍无法通过，自动降级为 `@antithesishq/bombadil/browser/defaults`（内置默认不变量探索），同时在 Proof Bundle 中标注 `specFallback: true` 与原因，确保整个验证绝不卡死。

### 阶段 3：零 Token 确定性并行执行（`Promise.allSettled`）
规则就绪后，**完全脱离 LLM**，并行启动两条确定性轨道，通过 `execa` 管控超时与进程树清理：

#### 轨道 A：Bombadil 行为探索与最小复现缩减
1. **执行探索**：
   ```bash
   bombadil browser test \
     --time-limit 30s \
     --exit-on-violation \
     --width 1280 --height 800 \
     --output-path .proof-workbench/runs/<runId>/bombadil-raw \
     [--cookie ...] [--header ...] \
     <targetUrl> <specFile>
   ```
2. **基于标准退出码分支处理**：
   - `exitCode === 0`：所有不变量通过，记录探索步数与覆盖率。
   - `exitCode === 1`：环境或启动错误（如 dev server 未启动），直接上报环境诊断，不误判为业务 Bug。
   - `exitCode === 2`：**发现不变量违例** → 自动触发缩减：
     ```bash
     bombadil browser shrink --headless \
       --trace .proof-workbench/runs/<runId>/bombadil-raw \
       --property <violatedProperty> \
       --parallelism 4 \
       <targetUrl> <specFile>
     ```
3. **提取结构化 Trace 与每步截图**：
   ```bash
   bombadil trace <shrunkTraceDir> \
     --screenshots .proof-workbench/runs/<runId>/trace-screens \
     --json > .proof-workbench/runs/<runId>/trace-states.json
   ```
   将 `trace-states.json` 标准化为 `ShrunkTraceStep[]`（步骤序号、触发动作、DOM 提取值、Console 报错、对应 `<index>.png` 相对路径）。

#### 轨道 B：Playwright 视觉基线对比与差异块裁切
对 `expectedChangeRoutes ∪ regressionGuardRoutes` 中的每个路由（并发上限 3 个 Page）：
1. 启动 Playwright 无头页面（复用 `.proof-workbench.json` 中的 `storageState` / `headers` / `viewport`），等待 `networkidle` + 禁用 CSS 动画（注入确定性样式表减少闪烁），采集：
   - 全页截图 `current.png`
   - Console 错误 & 失败网络请求（4xx/5xx）
   - 精简无障碍/DOM 结构摘要（仅用于辅助归因）
2. **本地基线模式处理**：
   - 从 SQLite `visual_baselines` 查找该路由+视口最新已批准的 `baseline.png`。
   - **首次运行无基线时**：自动标记为 `BASELINE_INITIALIZED`，将当前图设为初始基线并提示用户在工作台确认，不报假警。
   - **存在基线时**：拉取 SQLite `ignore_regions` 中该路由已配置的动态忽略区（如时间戳、随机 Avatar），调用 `odiff-bin`：
     ```ts
     const result = await compare(baselinePath, currentPath, diffPath, {
       threshold: 0.1,
       antialiasing: true,
       failOnLayoutDiff: false,
       captureDiffLines: true,
       captureDiffCols: true,
       ignoreRegions,
     });
     ```
3. **差异区块提取（为多模态省 Token）**：
   - 若 `result.match === true`：**零 Token 直接判定为 `UNCHANGED`**。
   - 若存在像素差异：结合 `diffLines` & `diffCols` 聚类计算差异区域 `BoundingBox[]`（带适当 padding），用 `sharp` 分别从基线图、当前图、Diff 高亮图裁切出紧凑的局部对比拼图（并缩放至长边 ≤ 1024px 的 PNG/WebP），只把真正变化的区域交给下一阶段。

### 阶段 4：分级多模态智能判定（`pi-ai`）
这是**第二个 AI 介入点**，按成本从低到高分级路由：
1. **Tier 0（零 Token 规则过滤）**：像素完全一致且无 Console/Network 错误的路由直接通过；命中用户历史 HITL 忽略规则的区域自动折叠。
2. **Tier 1（视觉多模态模型智能甄别）**：仅对有像素差异块或有 Bombadil 违例的条目，调用 `pi-ai` 的 `complete()` / `stream()`：
   - **输入**：`git diff` 改动意图摘要 + 该路由属于「预期改动区」还是「非迭代防回归区」 + 历史误报记忆 + `ImageContent`（裁切后的局部三联对比图：基准 / 当前 / Diff 红框）+ Console 错误。
   - **强约束结构化输出（TypeBox 校验）**：强制模型通过单个终端工具调用返回严格符合 `TriageVerdictSchema` 的结果：
     - `verdict`: `'EXPECTED_CHANGE' | 'BREAKING_REGRESSION' | 'INVARIANT_VIOLATION' | 'NEEDS_REVIEW'`
     - `confidence`: `0..1`
     - `summary`: 一句话中文结论（例如：“修改顶部 Header 高度导致侧边导航栏顶部被遮挡 16px”）
     - `suspectedCause`: 关联的具体改动文件或样式线索
     - `suggestedFixPrompt`: 可直接发给 Coding Agent 的精简修复指令
3. **账单聚合**：从每次 `pi-ai` 调用的 `result.usage` 中累加 `inputTokens`、`outputTokens`、`cacheReadTokens` 与 `cost.total`，写入本次 Run。

### 阶段 5：持久化、推送工作台与双面输出
- 将完整 `ProofBundle` 写入 SQLite `runs` 表及 `.proof-workbench/runs/<runId>/proof-bundle.json`。
- **CLI 模式**：拉起或复用本地 Hono 服务，在终端打印简洁结论并输出工作台 URL（如 `http://127.0.0.1:4173/runs/<runId>`）。
- **MCP 模式**：返回极度精简的纯文本/JSON 诊断摘要给 Coding Agent，驱动其自动修复并再次调用验证。

---

## 五、核心数据契约与本地存储设计

### 1. 统一契约：`ProofBundle`（TypeBox Schema 核心片段）

前后端、`core`、MCP 与离线 HTML 报告全部共享同一份 TypeBox 定义：

```ts
import { Type, type Static } from "@mariozechner/pi-ai";

export const VerdictEnum = Type.Union([
  Type.Literal("PASS"),
  Type.Literal("REGRESSION_DETECTED"),
  Type.Literal("NEEDS_REVIEW"),
  Type.Literal("ENV_ERROR"),
]);

export const RouteVerdictEnum = Type.Union([
  Type.Literal("UNCHANGED"),
  Type.Literal("BASELINE_INITIALIZED"),
  Type.Literal("EXPECTED_CHANGE"),
  Type.Literal("BREAKING_REGRESSION"),
  Type.Literal("NEEDS_REVIEW"),
]);

export const BoundingBoxSchema = Type.Object({
  x: Type.Number(),
  y: Type.Number(),
  width: Type.Number(),
  height: Type.Number(),
});

export const ShrunkTraceStepSchema = Type.Object({
  index: Type.Number(),
  timestampMs: Type.Number(),
  action: Type.String(),              // e.g. 'Click <button "Submit">'
  url: Type.String(),
  screenshotAsset: Type.String(),     // 相对资产路径或单文件模式下的 data URI
  extractedState: Type.Record(Type.String(), Type.Unknown()),
  consoleErrors: Type.Array(Type.String()),
  isViolationStep: Type.Boolean(),
});

export const VisualDiffItemSchema = Type.Object({
  route: Type.String(),
  zone: Type.Union([Type.Literal("expected"), Type.Literal("regression_guard")]),
  verdict: RouteVerdictEnum,
  confidence: Type.Number(),
  diffPercentage: Type.Number(),
  baselineAsset: Type.Optional(Type.String()),
  currentAsset: Type.String(),
  diffOverlayAsset: Type.Optional(Type.String()),
  boundingBoxes: Type.Array(BoundingBoxSchema),
  aiSummary: Type.String(),
  suspectedCause: Type.Optional(Type.String()),
  suggestedFix: Type.Optional(Type.String()),
  hitlStatus: Type.Union([
    Type.Literal("pending"),
    Type.Literal("approved_baseline"),
    Type.Literal("confirmed_bug"),
    Type.Literal("ignored_noise"),
  ]),
});

export const ProofBundleSchema = Type.Object({
  schemaVersion: Type.Literal("1.0"),
  runId: Type.String(),
  createdAt: Type.String(),
  git: Type.Object({
    branch: Type.String(),
    baseRef: Type.String(),
    commitSha: Type.String(),
    changedFiles: Type.Array(Type.String()),
    intentSummary: Type.String(),
  }),
  overallVerdict: VerdictEnum,
  metrics: Type.Object({
    durationMs: Type.Number(),
    invariantPassed: Type.Number(),
    invariantFailed: Type.Number(),
    unexpectedRegressions: Type.Number(),
    expectedChanges: Type.Number(),
    tokens: Type.Object({
      input: Type.Number(),
      output: Type.Number(),
      totalUsd: Type.Number(),
    }),
  }),
  bombadil: Type.Object({
    status: Type.Union([Type.Literal("passed"), Type.Literal("violated"), Type.Literal("error"), Type.Literal("skipped")]),
    specPath: Type.String(),
    specAutoFixAttempts: Type.Number(),
    usedDefaultFallback: Type.Boolean(),
    violatedProperty: Type.Optional(Type.String()),
    rawStepCount: Type.Optional(Type.Number()),
    shrunkSteps: Type.Array(ShrunkTraceStepSchema),
    aiRootCause: Type.Optional(Type.String()),
    suggestedFix: Type.Optional(Type.String()),
  }),
  visualDiffs: Type.Array(VisualDiffItemSchema),
});

export type ProofBundle = Static<typeof ProofBundleSchema>;
```

### 2. 项目配置文件（`.proof-workbench.json`）

保持极简零心智负担，大部分字段可自动探测或省略：

```json
{
  "targetUrl": "http://localhost:5173",
  "baseRef": "main",
  "routes": ["/", "/dashboard", "/settings"],
  "viewport": { "width": 1280, "height": 800 },
  "bombadil": {
    "timeLimit": "30s",
    "shrinkParallelism": 4
  },
  "auth": {
    "headers": {},
    "cookies": [],
    "playwrightStorageState": ".proof-workbench/auth.json"
  },
  "models": {
    "planner": { "provider": "anthropic", "id": "claude-sonnet-4-20250514" },
    "vision": { "provider": "anthropic", "id": "claude-sonnet-4-20250514" }
  }
}
```

### 3. SQLite 本地数据库表设计（Drizzle ORM · `.proof-workbench/state.db`）

| 表名 | 核心字段 | 用途 |
| :--- | :--- | :--- |
| `runs` | `id`, `branch`, `commit_sha`, `status`, `overall_verdict`, `duration_ms`, `cost_usd`, `bundle_json`, `created_at` | 保存每次验证运行记录、断点状态与完整 ProofBundle。 |
| `visual_baselines` | `id`, `route`, `viewport_key`, `image_path`, `image_hash`, `approved_from_run_id`, `updated_at` | 维护每条路由最新经人类（或初始化）确认的视觉基准图。 |
| `hitl_decisions` | `id`, `run_id`, `route`, `decision` (`approved_baseline`/`confirmed_bug`/`ignored_noise`), `reason`, `pattern_fingerprint`, `created_at` | 沉淀人类验收记忆；下次做多模态智能判定时自动注入该路由的历史确认偏好，越用越准。 |
| `ignore_regions` | `id`, `route`, `viewport_key`, `x1`, `y1`, `x2`, `y2`, `label`, `created_at` | 存储用户在工作台上框选的动态噪音忽略区，直接透传给 `odiff-bin` 的 `ignoreRegions`。 |

---

## 六、双面接口设计：Web 工作台与 MCP Server

### 1. 本地 Hono 服务 API 与实时流

| 端点 | 方法 | 作用 |
| :--- | :--- | :--- |
| `/api/runs` | `GET` | 获取历史运行列表（支持按分支筛选）。 |
| `/api/runs/:id` | `GET` | 获取指定 Run 的完整 `ProofBundle`。 |
| `/api/runs/:id/stream` | `GET (SSE)` | 订阅实时运行事件（映射 `pi-agent-core` 的 `tool_execution_start/end`、`onUpdate` 与阶段切换进度）。 |
| `/api/runs/:id/decisions` | `POST` | 提交人类 HITL 动作：批准为新基线（同步更新 `visual_baselines`）、标记回归 Bug、或标记噪音写入记忆库。 |
| `/api/routes/ignore-regions` | `POST` | 新增视觉忽略区域（例如动态时钟/图表区）。 |
| `/api/runs/:id/export` | `POST` | 生成单文件静态 HTML 离线报告并返回下载路径。 |
| `/api/assets/*` | `GET` | 安全托管 `.proof-workbench/` 下的截图与 Diff 图像资产（严格防路径穿越）。 |

### 2. 单文件离线 HTML 报告（给 GitHub PR Reviewer）
- `packages/web` 使用 `vite-plugin-singlefile` 维护一个独立的构建入口 `report.html`，将所有 JS/CSS 内联进单文件。
- `proof-workbench export <runId>` 执行时，自动将 `ProofBundle` 中的 PNG 截图经 `sharp` 转为紧凑 WebP base64，注入 `<script>window.__PROOF_BUNDLE__ = ...</script>`，输出一个约 300KB–1.5MB 的独立 HTML 文件，双击即可完整交互（含时间轴播放和卷帘 Diff，仅将 HITL 写操作按钮变为只读状态）。

### 3. Web 工作台 UI 设计规范与质感基准（Product Taste）

为了让用户打开工作台的第一秒就愿意停下来使用，前端 UI 严格对齐 **Linear / Vercel (Geist) / Chromatic / Playwright Trace Viewer** 四款业界标杆的交互与审美标准：

1. **克制的单色骨架 + 语义色只用于信号**：
   - 界面主骨架采用极简中性灰阶（深浅双主题自适应），`1px` 极细边框建立清晰的层次，杜绝花哨渐变、重阴影和营销感卡片。
   - 彩色只留给需要人注意的验收信号：赤红（意外回归 / 不变量违例）、翡翠绿（零差异通过 / 已批准基线）、琥珀黄（待复核 / 动态忽略区）、低调蓝（预期改版）。
2. **信息密度与排版秩序**：
   - 所有数字指标（耗时、差异百分比、Token 数、费用、步骤索引）强制启用 `font-mono tabular-nums`，保证数字切换和对齐丝滑不抖动。
   - **10 秒验收动线**：首屏顶部固定精简结论卡 + 4 格 KPI，默认将**「意外回归区」置顶展开**、将**「预期改动区」次级展示**、将**「零差异路由」默认折叠**，不让用户在大海里捞针。
3. **丝滑的微交互与键盘优先**：
   - 视觉 Diff 支持**卷帘拖拽（Curtain） / 红框高亮（Overlay） / 左右并排（Side-by-Side）**一键切换，支持鼠标和触控板流畅拖动，并叠加显示动态忽略区。
   - 最小复现时间轴支持**自动播放 + 时间轴滑块 + 键盘 `←`/`→` 单步步进**，同步联动截图、触发动作、LTL 属性结果和 DOM 提取快照；全局支持 `1`/`2`/`3` 键切换三大核心视图。
   - HITL 按钮（批准为新基线 / 确认为回归 Bug / 记为动态噪音）采用乐观更新，点完即刻刷新左侧分区与顶部结论卡计数。

### 4. MCP Server 协议设计（给 Coding Agent）
通过 `proof-workbench mcp` 启动 `StdioServerTransport`，向 Claude Code / Cursor / Codex 暴露以下工具：

1. **`verify_ui_proof`**（核心闭环工具）
   - **输入参数**：
     - `targetUrl?: string`（默认读取配置）
     - `routes?: string[]`（可选缩小验证范围）
     - `mode?: 'quick' | 'full'`（`quick` 15 秒快速探索 + 仅跑受影响路由；`full` 完整探索 + 防回归区全检）
   - **返回内容（严格控制 Token 体积）**：
     - 顶层结论（`PASS` / `REGRESSION_DETECTED` / `NEEDS_REVIEW`）
     - 如有不变量违例：违例属性名 + 缩减后的 3–5 步最小复现步骤文本 + 对应 Console 报错 + AI 根因推测
     - 如有视觉回归：仅列出非迭代区 `BREAKING_REGRESSION` 的路由名、差异占比、坐标框与根因描述（**不直接返回大图片**，避免撑爆 Coding Agent 上下文）
     - 本地 Web 工作台链接（方便人类随时点开看图）
2. **`get_proof_summary`**
   - 查询最近一次运行的结论与未解决回归项，便于 Coding Agent 在修复中途复查目标。

---

## 七、靶子应用与 `promptfoo` Eval 评测设计

为了避免“对着空气写 Agent”，**靶子应用从第 1 天就开始建设**，并在 Phase 3 演进为 20-Case 评测集：

1. **MVP 靶子应用（`examples/target-app`，React + Vite）**：
   一个麻雀虽小五脏俱全的 SaaS 看板/任务管理 Demo（含列表筛选、新建/编辑表单、顶部导航栏、设置页、侧边栏），用 Git 分支或 Feature Flag 预埋 3 类标准测试场景：
   - **Case 1（隐藏状态竞态 Bug）**：快速连续切换筛选条件并点击提交时触发异步竞态，导致列表状态错乱或抛未捕获异常 → 检验 Bombadil 探索 + `shrink` 最小复现能力。
   - **Case 2（非迭代区样式回归）**：按 PR 意图修改设置页按钮/表单样式，但因修改了共享 CSS 变量或全局样式，意外把 Dashboard 页面的卡片布局或侧栏撑歪 → 检验「预期改动 vs 意外回归」意图分区与多模态智能甄别能力。
   - **Case 3（合理的 UI 改版）**：把列表页卡片重构为更清爽的新版布局，伴随按钮文案和 DOM 结构变化 → 检验规则自动纠错适配能力与**零误报**能力（应判定为 `EXPECTED_CHANGE`）。
2. **`promptfoo` 20-Case 评测基准（Phase 3）**：
   - 10 个真实回归/状态 Bug + 10 个合理改版/动态噪音 Case，固定截图与 diff 快照作为确定性输入，自动跑多模型对比，量化指标写入开源仓库 README：
     - 回归检出率（Recall / 1 - FN）
     - 合理改版误报率（FP Rate）
     - 单次全量验证平均耗时 & 平均 Token 成本（美元）

---

## 八、分阶段实施路线与验收标准（DoD）

| 阶段 | 周期 | 核心交付 | 验收标准（Definition of Done） |
| :--- | :--- | :--- | :--- |
| **Step 0：基建与技术探针** | 第 1–2 天 | 初始化 pnpm Monorepo、靶子应用 3 个场景分支；验证 `pi-ai` / `pi-agent-core` 与 `@antithesishq/bombadil` 实际 CLI 联调 | 本地命令成功跑通 `bombadil test → shrink → trace --screenshots --json`；`pi-agent-core` 成功调用 TypeBox 工具并打印 Token 费用。 |
| **Phase 1：最小 Agent 闭环** | 第 1–2 周 | `packages/core` 完整 5 阶段管道（Git/依赖分析、规则自动生成与 3 次熔断纠错、Bombadil 缩减、Playwright + odiff 基线对比与裁切、多模态智能判定）、SQLite/Drizzle 落盘、`proof-workbench run` CLI | 对靶子应用 3 个场景分别运行 CLI，稳定产出合法 `proof-bundle.json`：Case 1 抓出缩减复现路径、Case 2 抓出非迭代区样式回归、Case 3 判定预期改动无误报。 |
| **Phase 2：10 秒工作台与 HITL** | 第 3–4 周 | Hono 本地服务 + SSE 实时进度流；Vite + React 工作台 3 大核心视图（结论卡 / 复现时间轴 / 卷帘 Diff）；一键批准基线与忽略区持久化；单文件 HTML 导出 | 浏览器打开工作台可在 10 秒内定位问题；点击「批准为新基线」后重跑立即转绿；导出的单文件 HTML 断网双击可用。 |
| **Phase 3：MCP 闭环、Eval 与开源发布** | 第 5–6 周 | `proof-workbench mcp` 接入真实 Coding Agent 工作流；`promptfoo` 20-Case 评测报告；静态部署 5 秒在线交互 Demo + 开源文档 | 在真实 Coding Agent 中跑通「改代码 → 调 `verify_ui_proof` → 拿缩减复现修 Bug → 重验全绿」；README 附带实测误报率/成本数据与在线 Demo。 |
