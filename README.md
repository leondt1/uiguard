# UIGuard

> Local-first UI Verification & Regression Guard for AI Coding.

读取 `git diff` 理解改动意图 → AI 自动生成并纠错 Bombadil 测试规则 → 零 Token 本地探索缩减复现路径 & 视觉像素对比 → AI 结合改动意图看图甄别“预期改动”与“意外回归” → 给人类 **10 秒工作台验收**，或通过 **MCP 自动回传给 Coding Agent 修完重验**。

## Packages

- `packages/core` (`@uiguard/core`) — Hybrid Verification Agent 引擎（`pi-ai` + `pi-agent-core`、Bombadil、Playwright + `odiff-bin` + `sharp`、SQLite + Drizzle）
- `packages/cli` (`@uiguard/cli`) — `uiguard` CLI 入口、Hono 本地服务、标准 MCP Server (`verify_ui_proof`)
- `packages/web` (`@uiguard/web`) — Linear / Vercel 风格 10 秒本地 Web 工作台 & 单文件离线 HTML 报告模板
- `examples/target-app` (`@uiguard/target-app`) — 预埋 3 类典型场景（状态竞态 Bug、非迭代区样式回归、合理改版）的靶子前端项目

## Quick Start (Step 0 Spike)

```bash
pnpm install
cp .env.example .env # 填入 OPENAI_API_KEY

# 运行核心技术探针
pnpm spike:pi
pnpm spike:bombadil
pnpm spike:visual
```
