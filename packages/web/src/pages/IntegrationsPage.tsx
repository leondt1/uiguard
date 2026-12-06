import { CheckCircle2, Copy, Terminal, XCircle } from "lucide-react";
import type { SystemStatus } from "../lib/types";

interface IntegrationsPageProps {
  systemStatus: SystemStatus | null;
  showToast: (msg: string) => void;
}

export function IntegrationsPage({
  systemStatus,
  showToast,
}: IntegrationsPageProps) {
  const mcpJson = JSON.stringify(
    systemStatus?.mcpSnippet ?? {
      mcpServers: {
        uiguard: {
          command: "uiguard",
          args: ["mcp"],
        },
      },
    },
    null,
    2
  );

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      showToast("复制失败，请手动选中复制");
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">MCP 与系统接入</h1>
        <p className="text-xs text-[var(--muted-foreground)] mt-1">
          检查本机大模型密钥与数据目录，一键把 UIGuard 接入 Claude Code、Cursor 等 AI 编程助手。
        </p>
      </div>

      {/* Runtime Environment Status */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--card-border)] text-sm font-semibold">
          本机运行环境与模型凭据状态
        </div>
        <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          {(
            [
              ["OPENAI_API_KEY", systemStatus?.apiKeys.openai],
              ["ANTHROPIC_API_KEY", systemStatus?.apiKeys.anthropic],
              ["GEMINI_API_KEY", systemStatus?.apiKeys.google],
            ] as const
          ).map(([key, ok]) => (
            <div
              key={key}
              className="p-3.5 rounded-lg border border-[var(--border)] surface-subtle flex items-center justify-between"
            >
              <code className="font-mono">{key}</code>
              {ok ? (
                <span className="inline-flex items-center gap-1 text-[var(--success)] font-medium">
                  <CheckCircle2 size={13} />
                  <span>已配置</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[var(--muted-foreground)]">
                  <XCircle size={13} />
                  <span>未配置</span>
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="px-5 py-3 border-t border-[var(--card-border)] surface-subtle text-xs text-[var(--muted-foreground)] flex flex-wrap items-center justify-between gap-2 font-mono">
          <span>
            默认模型：{systemStatus?.defaultModels.planner.provider}/
            {systemStatus?.defaultModels.planner.id}
          </span>
          <span className="truncate">
            SQLite 状态目录：{systemStatus?.stateDir ?? ".uiguard"}
          </span>
        </div>
      </section>

      {/* MCP Config Snippet */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--card-border)] flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">
              AI 编程助手接入配置（MCP 协议 · 支持 Claude Code / Cursor / Codex）
            </div>
            <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
              向 AI 助手提供 <code className="font-mono">verify_ui_proof</code> 与{" "}
              <code className="font-mono">get_proof_summary</code> 工具，只返回精简的问题清单和修复建议，不塞大图浪费上下文。
            </div>
          </div>
          <button
            type="button"
            onClick={() => copy(mcpJson, "已复制 MCP 配置 JSON")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--secondary)] hover:opacity-90 cursor-pointer shrink-0"
          >
            <Copy size={13} />
            <span>复制 JSON</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono overflow-x-auto bg-[var(--background)] leading-relaxed">
          <code>{mcpJson}</code>
        </pre>
      </section>

      {/* CLI Cheat Sheet */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--card-border)] flex items-center gap-2 text-sm font-semibold">
          <Terminal size={14} />
          <span>命令行常用指令速查</span>
        </div>
        <div className="p-5 space-y-2.5 text-xs font-mono">
          {[
            ["uiguard init", "初始化当前项目配置文件与本地数据库"],
            ["uiguard run", "运行完整 5 步测试并输出结论摘要"],
            ["uiguard serve", "启动本地多项目可视化工作台（默认端口 4173）"],
            ["uiguard export <runId>", "导出独立单文件离线 HTML 报告（可直接发同事双击打开）"],
            ["uiguard mcp", "启动 MCP 服务，供 AI 编程助手自动调用验收"],
          ].map(([cmd, desc]) => (
            <div
              key={cmd}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-3 py-2 rounded-lg border border-[var(--border)] surface-subtle"
            >
              <code className="text-[var(--foreground)] font-semibold">{cmd}</code>
              <span className="font-sans text-[var(--muted-foreground)]">
                {desc}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
