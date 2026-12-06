import type { ProofBundle } from "@uiguard/core/types";
import {
  formatCompactTokens,
  formatDurationMs,
  isActiveRegression,
} from "../lib/types";

interface ExecutiveSummaryCardProps {
  bundle: ProofBundle;
  isOfflineReport: boolean;
  isStreaming: boolean;
}

export function ExecutiveSummaryCard({
  bundle,
  isOfflineReport,
  isStreaming,
}: ExecutiveSummaryCardProps) {
  const activeRegressions = bundle.visualDiffs.filter(isActiveRegression).length;
  const needsReviewCount = bundle.visualDiffs.filter(
    (d) => d.verdict === "NEEDS_REVIEW" && d.hitlStatus === "pending"
  ).length;
  const expectedChanges = bundle.visualDiffs.filter(
    (d) => d.verdict === "EXPECTED_CHANGE"
  ).length;
  const hasBombadilViolation = bundle.bombadil.status === "violated";
  const hasEnvError =
    bundle.overallVerdict === "ENV_ERROR" || bundle.bombadil.status === "error";

  const blockerCount = activeRegressions + (hasBombadilViolation ? 1 : 0);

  let badgeClass = "tint-success";
  let badgeText = "全部验证通过";

  if (isStreaming) {
    badgeClass = "tint-primary";
    badgeText = "验证管道运行中...";
  } else if (hasEnvError) {
    badgeClass = "tint-error";
    badgeText = "环境或运行异常";
  } else if (blockerCount > 0) {
    badgeClass = "tint-error";
    badgeText = `发现 ${blockerCount} 项阻断问题`;
  } else if (needsReviewCount > 0) {
    badgeClass = "tint-warning";
    badgeText = `${needsReviewCount} 项待人工复核`;
  }

  const totalInvariants =
    bundle.metrics.invariantPassed + bundle.metrics.invariantFailed;
  const totalVisualGuarded = bundle.visualDiffs.length;
  const cleanVisualCount = Math.max(0, totalVisualGuarded - activeRegressions);
  const zeroTokenPct = Math.round((bundle.metrics.zeroTokenRatio ?? 1) * 100);

  const shrunkCount = bundle.bombadil.shrunkSteps.length;
  const rawStepCount = bundle.bombadil.rawStepCount;
  const reductionLabel =
    hasBombadilViolation && rawStepCount
      ? `${rawStepCount} 步→浓缩为 ${shrunkCount} 步`
      : bundle.bombadil.status === "passed"
        ? `探索 ${rawStepCount ?? 0} 步无异常`
        : bundle.bombadil.status === "skipped"
          ? "本次已跳过"
          : bundle.bombadil.status === "error"
            ? "运行异常"
            : "等待执行";

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
      <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--card-border)]">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              id="overall-badge"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${badgeClass}`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              <span>{badgeText}</span>
            </span>
            <span className="text-xs text-[var(--muted-foreground)] font-mono">
              编号 #{bundle.runId} · {new Date(bundle.createdAt).toLocaleString()}
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-md border tint-muted">
              {isOfflineReport ? "离线分享报告（只读）" : "支持 AI 编程助手接入"}
            </span>
          </div>
          <p className="text-sm text-[var(--foreground)] leading-relaxed">
            改动意图：<span className="font-medium">{bundle.git.intentSummary}</span>
            {!isStreaming && (
              <>
                {" — "}
                {blockerCount === 0 ? (
                  <span className="text-[var(--success)] font-medium">
                    无未处理意外回归或行为违例。
                  </span>
                ) : (
                  <>
                    检测到{" "}
                    <strong className="font-semibold">
                      {activeRegressions} 处页面视觉异常
                    </strong>
                    {hasBombadilViolation && (
                      <>
                        {" "}
                        及{" "}
                        <strong className="font-semibold">
                          1 项交互异常（规则：{bundle.bombadil.violatedProperty ?? "交互检查"}，
                          {shrunkCount} 步可复现）
                        </strong>
                      </>
                    )}
                    。
                  </>
                )}
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[var(--muted-foreground)] hidden xl:inline">
            快捷键
          </span>
          <span className="kbd hidden xl:inline">1</span>
          <span className="kbd hidden xl:inline">2</span>
          <span className="kbd hidden xl:inline">3</span>
          <span className="text-xs text-[var(--muted-foreground)] hidden xl:inline">
            切换视图
          </span>
        </div>
      </div>

      {/* Crisp Tabular KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[var(--card-border)] surface-subtle">
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-[var(--muted-foreground)]">
              交互稳定性检查
            </div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className="text-base font-semibold font-mono tabular-nums">
                {bundle.metrics.invariantPassed} / {totalInvariants || 1}
              </span>
              <span
                className={`text-xs ${
                  bundle.metrics.invariantFailed > 0
                    ? "text-[var(--error)]"
                    : "text-[var(--success)]"
                }`}
              >
                {bundle.metrics.invariantFailed > 0
                  ? `${bundle.metrics.invariantFailed} 项异常`
                  : "全部通过"}
              </span>
            </div>
          </div>
          <span className="text-xs text-[var(--muted-foreground)]">
            {reductionLabel}
          </span>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-[var(--muted-foreground)]">
              页面视觉防回归
            </div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className="text-base font-semibold font-mono tabular-nums">
                {cleanVisualCount} / {totalVisualGuarded}
              </span>
              <span
                className={`text-xs ${
                  activeRegressions > 0
                    ? "text-[var(--error)]"
                    : "text-[var(--success)]"
                }`}
              >
                {activeRegressions > 0
                  ? `${activeRegressions} 处意外异常`
                  : "全部正常"}
              </span>
            </div>
          </div>
          <span className="text-xs text-[var(--muted-foreground)]">
            {expectedChanges} 处预期改版
          </span>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-[var(--muted-foreground)]">
              总耗时（本地无AI执行）
            </div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className="text-base font-semibold font-mono tabular-nums">
                {formatDurationMs(bundle.metrics.durationMs)}
              </span>
              <span className="text-xs text-[var(--success)]">
                {zeroTokenPct}% 页面无需AI
              </span>
            </div>
          </div>
          <span className="text-xs font-mono text-[var(--muted-foreground)]">
            共 {totalVisualGuarded} 页
          </span>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-[var(--muted-foreground)]">
              本次 AI 费用
            </div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className="text-base font-semibold font-mono tabular-nums">
                ${bundle.metrics.tokens.totalUsd.toFixed(4)}
              </span>
              <span className="text-xs text-[var(--muted-foreground)]">
                {formatCompactTokens(
                  bundle.metrics.tokens.input,
                  bundle.metrics.tokens.output
                )}
              </span>
            </div>
          </div>
          <span className="text-xs text-[var(--muted-foreground)]">
            {bundle.bombadil.usedDefaultFallback
              ? "默认健康规则"
              : `规则自检修正 ${bundle.bombadil.specAutoFixAttempts} 次`}
          </span>
        </div>
      </div>
    </section>
  );
}
