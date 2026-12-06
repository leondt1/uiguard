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
            ? `自动交互探索全部通过（共执行 ${bundle.bombadil.rawStepCount ?? 0} 步操作，未发现异常）`
            : bundle.bombadil.status === "error"
              ? "自动交互探索遇到环境异常"
              : "本次运行未产生异常复现步骤"}
        </h3>
        <p className="text-xs text-[var(--muted-foreground)] max-w-lg mx-auto">
          {bundle.bombadil.errorMessage ??
            "所有交互稳定性规则与页面报错检查均已通过，无需复现排查。"}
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
              发现交互异常
            </span>
            <code className="text-sm font-semibold font-mono">
              触发规则：{bundle.bombadil.violatedProperty ?? "交互检查"}
            </code>
            <span className="text-xs px-2 py-0.5 rounded-md border tint-primary font-mono">
              {bundle.bombadil.shrinkFallback
                ? `原始操作记录（共 ${steps.length} 步）`
                : `已浓缩：${rawSteps} 步 → ${steps.length} 步最小复现`}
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
                    <span className="font-semibold">步骤 {s.index}</span>
                    <span
                      className={
                        s.isViolationStep
                          ? "text-[var(--error)]"
                          : "text-[var(--success)]"
                      }
                    >
                      {s.isViolationStep ? "触发异常" : "正常"}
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
                步骤 {currentStep.index} / {steps[steps.length - 1]?.index ?? 0} ·{" "}
                {currentStep.url}
              </span>
              <span>每步界面快照</span>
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
              <div className="text-xs font-semibold tracking-wider text-[var(--muted-foreground)]">
                当时执行的操作
              </div>
              <div className="px-3 py-2 rounded-lg border border-[var(--border)] surface-subtle font-mono text-xs text-[var(--foreground)] break-all">
                {currentStep.action}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold tracking-wider text-[var(--muted-foreground)]">
                规则检查结果
              </div>
              <div
                className={`px-3 py-2 rounded-lg border text-xs font-medium ${
                  currentStep.isViolationStep ? "tint-error" : "tint-success"
                }`}
              >
                {currentStep.isViolationStep
                  ? `✗ 触发异常 — 规则「${bundle.bombadil.violatedProperty ?? "交互检查"}」未通过`
                  : `✓ 本步状态正常`}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold tracking-wider text-[var(--muted-foreground)]">
                当时页面状态数据
              </div>
              <pre className="p-3 rounded-lg border border-[var(--border)] bg-[var(--background)] font-mono text-xs overflow-x-auto leading-relaxed max-h-56">
                {JSON.stringify(currentStep.extractedState, null, 2)}
              </pre>
            </div>

            {currentStep.consoleErrors.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold tracking-wider text-[var(--error)]">
                  浏览器控制台报错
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
                <div className="text-xs font-semibold tracking-wider text-[var(--error)]">
                  AI 故障原因与修复建议
                </div>
                <div className="p-3 rounded-lg border tint-error text-xs leading-relaxed space-y-2">
                  <p>
                    {bundle.bombadil.aiRootCause ??
                      "在该步骤触发了交互异常，请检查页面状态更新或异步请求覆盖逻辑。"}
                  </p>
                  {bundle.bombadil.suggestedFix && (
                    <p className="opacity-90">修复建议：{bundle.bombadil.suggestedFix}</p>
                  )}
                  <button
                    type="button"
                    onClick={onCopyTracePrompt}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-current text-xs font-medium hover:opacity-80 cursor-pointer"
                  >
                    <Copy size={12} />
                    <span>复制 {steps.length} 步复现步骤给 AI 助手</span>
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
