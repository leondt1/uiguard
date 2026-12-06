import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Copy, Pause, Play } from "lucide-react";
import type { ProofBundle } from "@uiguard/core/types";
import { formatTimestampSec, resolveAssetSrc } from "../lib/types";

interface ShrunkTracePlayerProps {
  bundle: ProofBundle;
  onCopyTracePrompt: () => void;
}

export function ShrunkTracePlayer({
  bundle,
  onCopyTracePrompt,
}: ShrunkTracePlayerProps) {
  const steps = bundle.bombadil.shrunkSteps;
  const [activeStepIdx, setActiveStepIdx] = useState<number>(() => {
    const vioIdx = steps.findIndex((s) => s.isViolationStep);
    return vioIdx >= 0 ? vioIdx : Math.max(0, steps.length - 1);
  });
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    const vioIdx = steps.findIndex((s) => s.isViolationStep);
    setActiveStepIdx(vioIdx >= 0 ? vioIdx : Math.max(0, steps.length - 1));
    setIsPlaying(false);
  }, [bundle.runId, steps.length]);

  useEffect(() => {
    if (!isPlaying || steps.length === 0) return;
    const timer = window.setInterval(() => {
      setActiveStepIdx((prev) => {
        if (prev >= steps.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [isPlaying, steps.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft") {
        setIsPlaying(false);
        setActiveStepIdx((prev) => Math.max(0, prev - 1));
      } else if (e.key === "ArrowRight") {
        setIsPlaying(false);
        setActiveStepIdx((prev) => Math.min(Math.max(0, steps.length - 1), prev + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [steps.length]);

  if (steps.length === 0) {
    return (
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-8 text-center space-y-2">
        <div className="inline-flex items-center justify-center w-10 h-10 rounded-full border tint-success mx-auto">
          <CheckCircle2 size={18} />
        </div>
        <h3 className="text-sm font-semibold">
          {bundle.bombadil.status === "passed"
            ? `Bombadil 探索全部通过（${bundle.bombadil.rawStepCount ?? 0} 步无不变量违例）`
            : bundle.bombadil.status === "error"
              ? "Bombadil 运行遇到环境错误"
              : "本次运行未生成 Bombadil 违例复现轨迹"}
        </h3>
        <p className="text-xs text-[var(--muted-foreground)] max-w-lg mx-auto">
          {bundle.bombadil.errorMessage ??
            "所有已声明的 LTL 行为不变量与运行时错误检查均未触发违例，无需最小化复现路径。"}
        </p>
      </section>
    );
  }

  const currentStep = steps[Math.min(activeStepIdx, steps.length - 1)]!;
  const screenSrc = resolveAssetSrc(currentStep.screenshotAsset);
  const rawSteps = bundle.bombadil.rawStepCount ?? steps.length;

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        {/* Trace Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--card-border)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border tint-error">
              不变量违例
            </span>
            <code className="text-sm font-semibold font-mono">
              always({bundle.bombadil.violatedProperty ?? "invariant"})
            </code>
            <span className="text-xs px-2 py-0.5 rounded-md border tint-primary font-mono">
              {bundle.bombadil.shrinkFallback
                ? `原始轨迹 (Shrink 降级: ${steps.length} 步)`
                : `Shrink: ${rawSteps} 步 → ${steps.length} 步`}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (isPlaying) {
                  setIsPlaying(false);
                } else {
                  if (activeStepIdx >= steps.length - 1) setActiveStepIdx(0);
                  setIsPlaying(true);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer transition"
            >
              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
              <span>{isPlaying ? "暂停" : "自动播放"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setActiveStepIdx((p) => Math.max(0, p - 1));
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] text-xs surface-hover cursor-pointer"
            >
              <ArrowLeft size={12} />
              <span>上一步</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setActiveStepIdx((p) => Math.min(steps.length - 1, p + 1));
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] text-xs surface-hover cursor-pointer"
            >
              <span>下一步</span>
              <ArrowRight size={12} />
            </button>
          </div>
        </div>

        {/* Interactive Timeline Scrubber */}
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--card-border)] surface-subtle space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
            {steps.map((s, idx) => {
              const active = idx === activeStepIdx;
              return (
                <button
                  key={s.index}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveStepIdx(idx);
                  }}
                  className={`text-left p-2.5 rounded-lg border transition cursor-pointer ${
                    active
                      ? "border-[var(--primary)] bg-[var(--card)] shadow-sm"
                      : "border-[var(--border)] bg-[var(--background)]/60 surface-hover"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-mono mb-1">
                    <span className="font-semibold">Step {s.index}</span>
                    <span
                      className={
                        s.isViolationStep
                          ? "text-[var(--error)]"
                          : "text-[var(--success)]"
                      }
                    >
                      {s.isViolationStep ? "违例" : "OK"}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--muted-foreground)] truncate">
                    {s.action}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-[var(--muted-foreground)] whitespace-nowrap">
              时间轴
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, steps.length - 1)}
              value={activeStepIdx}
              onChange={(e) => {
                setIsPlaying(false);
                setActiveStepIdx(Number(e.target.value));
              }}
              className="w-full accent-[var(--primary)] cursor-pointer"
            />
            <span className="text-xs font-mono tabular-nums text-[var(--muted-foreground)] whitespace-nowrap">
              {formatTimestampSec(currentStep.timestampMs)}
            </span>
          </div>
        </div>

        {/* Synchronized Step Snapshot + State Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--card-border)]">
          {/* Left: Snapshot Viewport */}
          <div className="lg:col-span-7 p-4 sm:p-5 checkerboard">
            <div className="flex items-center justify-between mb-2.5 text-xs text-[var(--muted-foreground)]">
              <span className="font-medium text-[var(--foreground)]">
                Step {currentStep.index} / {steps[steps.length - 1]?.index ?? 0} ·{" "}
                {currentStep.url}
              </span>
              <span className="font-mono">bombadil trace --screenshots</span>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--background)] overflow-hidden shadow-sm">
              {screenSrc ? (
                <img
                  src={screenSrc}
                  alt={`Bombadil step ${currentStep.index}`}
                  className="w-full h-auto block"
                />
              ) : (
                <div className="h-72 flex items-center justify-center text-xs text-[var(--muted-foreground)]">
                  该步骤未附带截图
                </div>
              )}
            </div>
          </div>

          {/* Right: State / LTL / Console Inspector */}
          <div className="lg:col-span-5 p-4 sm:p-5 space-y-4 min-w-0">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                触发动作 (Action)
              </div>
              <div className="px-3 py-2 rounded-lg border border-[var(--border)] surface-subtle font-mono text-xs text-[var(--foreground)] break-all">
                {currentStep.action}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                不变量校验状态 (LTL)
              </div>
              <div
                className={`px-3 py-2 rounded-lg border text-xs font-medium ${
                  currentStep.isViolationStep ? "tint-error" : "tint-success"
                }`}
              >
                {currentStep.isViolationStep
                  ? `✗ VIOLATED — ${bundle.bombadil.violatedProperty ?? "invariant"} 不成立`
                  : `✓ PASSED — 不变量在此步骤成立`}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                DOM 状态提取快照 (Extractor)
              </div>
              <pre className="p-3 rounded-lg border border-[var(--border)] bg-[var(--background)] font-mono text-xs overflow-x-auto leading-relaxed max-h-56">
                {JSON.stringify(currentStep.extractedState, null, 2)}
              </pre>
            </div>

            {currentStep.consoleErrors.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--error)]">
                  Console Errors
                </div>
                <div className="p-3 rounded-lg border tint-error font-mono text-xs space-y-1">
                  {currentStep.consoleErrors.map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                </div>
              </div>
            )}

            {(currentStep.isViolationStep || bundle.bombadil.aiRootCause) && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--error)]">
                  AI 根因与修复建议
                </div>
                <div className="p-3 rounded-lg border tint-error text-xs leading-relaxed space-y-2">
                  <p>
                    {bundle.bombadil.aiRootCause ??
                      "不变量在该步骤被打破，请检查前端异步竞态或状态同步逻辑。"}
                  </p>
                  {bundle.bombadil.suggestedFix && (
                    <p className="opacity-90">建议：{bundle.bombadil.suggestedFix}</p>
                  )}
                  <button
                    type="button"
                    onClick={onCopyTracePrompt}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-current text-xs font-medium hover:opacity-80 cursor-pointer"
                  >
                    <Copy size={12} />
                    <span>复制 {steps.length} 步复现与根因给 Coding Agent</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
