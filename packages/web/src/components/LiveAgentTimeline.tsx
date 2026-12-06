import type { ProofBundle } from "@uiguard/core/types";
import { formatDurationMs, type LiveLogEntry } from "../lib/types";

interface LiveAgentTimelineProps {
  bundle: ProofBundle;
  liveLogs: LiveLogEntry[];
}

export function LiveAgentTimeline({ bundle, liveLogs }: LiveAgentTimelineProps) {
  const stages = bundle.stages ?? [];

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left: 5-Stage Pipeline Trace & Live SSE Stream */}
      <div className="lg:col-span-7 space-y-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--card-border)] flex items-center justify-between">
            <span className="text-sm font-semibold">
              测试执行全过程（5 个步骤）
            </span>
            <span className="text-xs font-mono tabular-nums text-[var(--muted-foreground)]">
              总计 {formatDurationMs(bundle.metrics.durationMs)} · $
              {bundle.metrics.tokens.totalUsd.toFixed(4)}
            </span>
          </div>

          <div className="divide-y divide-[var(--card-border)]">
            {stages.length > 0 ? (
              stages.map((st) => {
                const isZeroToken = st.costUsd === 0;
                return (
                  <div
                    key={st.stage}
                    className="p-4 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`w-5 h-5 rounded-full text-xs font-mono flex items-center justify-center border ${
                            isZeroToken ? "tint-success" : "tint-primary"
                          }`}
                        >
                          {st.stage}
                        </span>
                        <span className="text-sm font-medium">{st.name}</span>
                        <span
                          className={`text-xs px-2 py-0.5 rounded border font-mono ${
                            isZeroToken ? "tint-success" : "tint-primary"
                          }`}
                        >
                          {isZeroToken
                            ? "无AI执行"
                            : `$${st.costUsd.toFixed(4)}`}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--muted-foreground)] pl-7 break-words">
                        {st.summary}
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[var(--muted-foreground)] shrink-0">
                      {formatDurationMs(st.durationMs)}
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="p-6 text-xs text-[var(--muted-foreground)] text-center">
                等待阶段事件写入...
              </div>
            )}
          </div>
        </div>

        {liveLogs.length > 0 && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--card-border)] flex items-center justify-between text-xs">
              <span className="font-semibold">实时运行日志</span>
              <span className="font-mono text-[var(--muted-foreground)]">
                {liveLogs.length} 条记录
              </span>
            </div>
            <div className="p-3 max-h-56 overflow-y-auto space-y-1.5 font-mono text-xs">
              {liveLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex items-start gap-2 text-[var(--muted-foreground)]"
                >
                  <span className="shrink-0 opacity-60">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                  <span className="text-[var(--foreground)] break-all">
                    [{log.event.type}]{" "}
                    {"message" in log.event
                      ? log.event.message
                      : "summary" in log.event
                        ? log.event.summary
                        : JSON.stringify(log.event)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: Generated Bombadil Spec Preview */}
      <div className="lg:col-span-5 rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[var(--card-border)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold font-mono truncate">
            {bundle.bombadil.specPath || "bombadil.spec.ts"}
          </span>
          <span
            className={`text-xs px-2 py-0.5 rounded border ${
              bundle.bombadil.usedDefaultFallback
                ? "tint-warning"
                : bundle.bombadil.specTypecheckPassed
                  ? "tint-success"
                  : "tint-muted"
            }`}
          >
            {bundle.bombadil.usedDefaultFallback
              ? "使用默认健康规则"
              : bundle.bombadil.specTypecheckPassed
                ? `语法检查通过（自检修正 ${bundle.bombadil.specAutoFixAttempts} 次）`
                : "未检查"}
          </span>
        </div>
        <pre className="p-4 text-xs font-mono overflow-x-auto leading-relaxed text-[var(--foreground)] bg-[var(--background)] max-h-[520px]">
          <code>
            {bundle.bombadil.specSource ??
              '// 未提供源码或已跳过 Bombadil 规则生成'}
          </code>
        </pre>
      </div>
    </section>
  );
}
