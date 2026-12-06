import { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Circle,
  Compass,
  Crosshair,
  Loader2,
  Radio,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { LiveFrameEvent, StageId } from "@uiguard/core/types";
import { formatDurationMs, type LiveLogEntry } from "../lib/types";

export interface LiveStageState {
  stage: StageId;
  name: string;
  status: "pending" | "running" | "completed" | "failed";
  summary?: string;
  durationMs?: number;
  costUsd?: number;
}

export const INITIAL_STAGE_STATES: Record<StageId, LiveStageState> = {
  1: { stage: 1, name: "变更影响面与路由分区", status: "pending" },
  2: { stage: 2, name: "Bombadil 规则生成与校验", status: "pending" },
  3: { stage: 3, name: "浏览器实时探索与视觉采图", status: "pending" },
  4: { stage: 4, name: "多模态视觉回归甄别", status: "pending" },
  5: { stage: 5, name: "生成 ProofBundle 与落盘", status: "pending" },
};

interface LiveTestMonitorProps {
  isStreaming: boolean;
  latestFrame: LiveFrameEvent | null;
  capturedFrames: LiveFrameEvent[];
  frameCount: number;
  stageStates: Record<StageId, LiveStageState>;
  liveLogs: LiveLogEntry[];
  liveStatusMsg: string | null;
  targetUrl?: string;
  viewport?: { width: number; height: number };
  onHide?: () => void;
}

function formatEventLine(log: LiveLogEntry): string {
  const evt = log.event;
  switch (evt.type) {
    case "live_frame":
      return evt.source === "bombadil"
        ? `[Bombadil #${evt.stepIndex ?? 0}] ${evt.action}`
        : `[Playwright ${evt.route ?? ""}] ${evt.action}`;
    case "stage_started":
      return `Stage ${evt.stage} 开始：${evt.message}`;
    case "stage_completed":
      return `Stage ${evt.stage} 完成：${evt.summary}`;
    case "stage_failed":
      return `Stage ${evt.stage} 失败：${evt.error}`;
    case "agent_event":
      return evt.toolName ? `Agent 工具 ${evt.toolName}：${evt.message}` : evt.message;
    case "bombadil_progress":
      return `Bombadil：${evt.message}`;
    case "route_started":
      return `开始采集路由 ${evt.route} (${evt.zone})`;
    case "route_completed":
      return `路由 ${evt.route} 完成：${evt.verdict} (${evt.diffPercentage.toFixed(2)}%)`;
    case "run_started":
      return `验证启动：${evt.targetUrl} (${evt.routes.length} 条路由)`;
    case "run_completed":
      return `验证完成：${evt.overallVerdict}`;
    case "run_failed":
      return `验证失败：${evt.error}`;
  }
}

export function LiveTestMonitor({
  isStreaming,
  latestFrame,
  capturedFrames,
  frameCount,
  stageStates,
  liveLogs,
  liveStatusMsg,
  targetUrl,
  viewport,
  onHide,
}: LiveTestMonitorProps) {
  const [displayedFrame, setDisplayedFrame] = useState<LiveFrameEvent | null>(
    latestFrame
  );
  const [pinnedFrameAsset, setPinnedFrameAsset] = useState<string | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  const selectedFrame = useMemo(() => {
    if (pinnedFrameAsset) {
      return (
        capturedFrames.find((f) => f.imageAsset === pinnedFrameAsset) ??
        latestFrame
      );
    }
    return latestFrame;
  }, [pinnedFrameAsset, capturedFrames, latestFrame]);

  // Preload next frame image before swapping to avoid white flicker between frames
  useEffect(() => {
    if (!selectedFrame) return;
    if (displayedFrame?.imageAsset === selectedFrame.imageAsset) return;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setDisplayedFrame(selectedFrame);
    };
    img.onerror = () => {
      if (!cancelled) setDisplayedFrame(selectedFrame);
    };
    img.src = `/api/assets/${selectedFrame.imageAsset}`;
    return () => {
      cancelled = true;
    };
  }, [selectedFrame, displayedFrame?.imageAsset]);

  // Auto-scroll live event feed
  useEffect(() => {
    const el = logContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [liveLogs.length]);

  const vpW = displayedFrame?.viewport?.width ?? viewport?.width ?? 1280;
  const vpH = displayedFrame?.viewport?.height ?? viewport?.height ?? 800;

  const clickOverlayStyle = useMemo(() => {
    const pt = displayedFrame?.clickPoint;
    if (!pt || vpW <= 0 || vpH <= 0) return null;
    const leftPct = Math.max(0, Math.min(100, (pt.x / vpW) * 100));
    const topPct = Math.max(0, Math.min(100, (pt.y / vpH) * 100));
    return { left: `${leftPct}%`, top: `${topPct}%` };
  }, [displayedFrame?.clickPoint, vpW, vpH]);

  const stageList: LiveStageState[] = [
    stageStates[1],
    stageStates[2],
    stageStates[3],
    stageStates[4],
    stageStates[5],
  ];

  const activeStage = stageList.find((s) => s.status === "running");

  return (
    <section
      data-testid="live-test-monitor"
      className="rounded-xl border border-[var(--primary)]/35 bg-[var(--card)] overflow-hidden shadow-sm"
    >
      {/* Top Control Bar */}
      <div className="px-4 py-2.5 border-b border-[var(--card-border)] flex flex-wrap items-center justify-between gap-2 surface-subtle">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 mr-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--border)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--border)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--border)]" />
          </div>

          {isStreaming ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono border tint-error">
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
              <span>LIVE 实时画面</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono border tint-success">
              <Radio size={11} />
              <span>直播回放</span>
            </span>
          )}

          {displayedFrame && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
                displayedFrame.source === "bombadil"
                  ? "tint-primary"
                  : "tint-success"
              }`}
            >
              {displayedFrame.source === "bombadil" ? (
                <>
                  <Compass size={11} />
                  <span>Bombadil 探索</span>
                </>
              ) : (
                <>
                  <Camera size={11} />
                  <span>Playwright 采图</span>
                </>
              )}
            </span>
          )}

          <div className="hidden sm:flex items-center px-2.5 py-0.5 rounded-md border border-[var(--border)] bg-[var(--background)] text-[11px] font-mono text-[var(--muted-foreground)] max-w-[360px] truncate">
            {displayedFrame?.url ?? targetUrl ?? "about:blank"}
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--muted-foreground)]">
          {displayedFrame?.stepIndex !== undefined && (
            <span className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]">
              Step #{displayedFrame.stepIndex}
            </span>
          )}
          {displayedFrame?.route && (
            <span className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]">
              {displayedFrame.route}
            </span>
          )}
          <span>已捕获 {frameCount} 帧</span>
          {pinnedFrameAsset && isStreaming && (
            <button
              type="button"
              onClick={() => setPinnedFrameAsset(null)}
              className="px-2 py-0.5 rounded border tint-primary font-sans font-medium cursor-pointer"
            >
              回到实时
            </button>
          )}
          {!isStreaming && onHide && (
            <button
              type="button"
              onClick={onHide}
              className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] font-sans cursor-pointer"
            >
              收起画板
            </button>
          )}
        </div>
      </div>

      {/* Main Split: Live Browser Screen (Left 8 cols) + Live Telemetry (Right 4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Live Viewport Container */}
        <div className="lg:col-span-8 bg-[#0b0d12] relative flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[var(--card-border)]">
          <div
            className="relative w-full overflow-hidden flex items-center justify-center"
            style={{ aspectRatio: `${vpW} / ${vpH}` }}
          >
            {displayedFrame ? (
              <>
                <img
                  src={`/api/assets/${displayedFrame.imageAsset}`}
                  alt={`Live browser frame: ${displayedFrame.action}`}
                  data-testid="live-frame-img"
                  className="w-full h-full object-contain select-none"
                />

                {/* Animated Click Crosshair & Ripple */}
                {clickOverlayStyle && displayedFrame.clickPoint && (
                  <div
                    data-testid="live-click-overlay"
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 z-20"
                    style={clickOverlayStyle}
                  >
                    <span className="absolute -inset-4 rounded-full bg-indigo-500/35 animate-ping" />
                    <span className="relative flex items-center justify-center w-6 h-6 rounded-full border-2 border-indigo-400 bg-indigo-500/25 shadow-lg">
                      <span className="w-2 h-2 rounded-full bg-white shadow" />
                    </span>
                    <span className="absolute left-5 -top-2 whitespace-nowrap px-1.5 py-0.5 rounded bg-zinc-950/90 border border-indigo-400/50 text-[10px] font-mono text-indigo-200 shadow">
                      click ({displayedFrame.clickPoint.x},{" "}
                      {displayedFrame.clickPoint.y})
                    </span>
                  </div>
                )}

                {/* Bottom Action Ticker Overlay */}
                <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-950/85 backdrop-blur border border-white/15 text-xs text-zinc-100 shadow-lg max-w-full">
                    {displayedFrame.clickPoint ? (
                      <Crosshair size={13} className="text-indigo-400 shrink-0" />
                    ) : (
                      <Camera size={13} className="text-emerald-400 shrink-0" />
                    )}
                    <span className="font-mono truncate">
                      {displayedFrame.action}
                    </span>
                  </div>
                  <span className="hidden sm:inline-block px-2 py-1 rounded-md bg-zinc-950/80 border border-white/10 text-[10px] font-mono text-zinc-300 shrink-0">
                    {new Date(displayedFrame.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              </>
            ) : (
              /* Pre-Stage 3 Waiting Screen */
              <div className="p-8 text-center max-w-md space-y-3 text-zinc-200">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
                  {activeStage?.stage === 2 ? (
                    <Sparkles size={20} className="text-indigo-400 animate-pulse" />
                  ) : (
                    <Loader2 size={20} className="text-indigo-400 animate-spin" />
                  )}
                </div>
                <div className="text-sm font-semibold">
                  {activeStage
                    ? `Stage ${activeStage.stage}：${activeStage.name}`
                    : "正在初始化验证环境…"}
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {liveStatusMsg ??
                    "准备分析目标页面并生成不变量规则，进入 Stage 3 浏览器执行后将自动接入实时测试画面与点击轨迹。"}
                </p>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] font-mono text-zinc-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
                  <span>{targetUrl ?? "等待目标 URL..."}</span>
                </div>
              </div>
            )}
          </div>

          {/* Captured Frames Filmstrip */}
          {capturedFrames.length > 0 && (
            <div className="px-3 py-2 border-t border-white/10 bg-zinc-950/90 flex items-center gap-2 overflow-x-auto">
              <span className="text-[10px] font-mono text-zinc-400 shrink-0 uppercase tracking-wider">
                画面帧
              </span>
              {capturedFrames.slice(-10).map((f) => {
                const isSelected = displayedFrame?.imageAsset === f.imageAsset;
                return (
                  <button
                    key={`${f.imageAsset}-${f.timestamp}`}
                    type="button"
                    onClick={() =>
                      setPinnedFrameAsset(
                        f.imageAsset === latestFrame?.imageAsset
                          ? null
                          : f.imageAsset
                      )
                    }
                    className={`relative shrink-0 w-24 rounded-md overflow-hidden border transition cursor-pointer ${
                      isSelected
                        ? "border-indigo-400 ring-1 ring-indigo-400/60"
                        : "border-white/15 opacity-75 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={`/api/assets/${f.imageAsset}`}
                      alt={f.action}
                      className="w-full h-14 object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 px-1 py-0.5 bg-black/75 text-[9px] font-mono text-zinc-200 truncate text-left">
                      {f.source === "bombadil"
                        ? `#${f.stepIndex ?? 0}`
                        : f.route ?? "visual"}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Side: Live 5-Stage Stepper + Action Stream */}
        <div className="lg:col-span-4 flex flex-col bg-[var(--card)] min-h-[280px]">
          <div className="px-4 py-3 border-b border-[var(--card-border)]">
            <div className="text-xs font-semibold mb-2.5 flex items-center justify-between">
              <span>5 阶段实时进度</span>
              <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                {stageList.filter((s) => s.status === "completed").length}/5 完成
              </span>
            </div>
            <div className="space-y-2">
              {stageList.map((st) => (
                <div key={st.stage} className="flex items-start gap-2 text-xs">
                  <div className="mt-0.5 shrink-0">
                    {st.status === "completed" ? (
                      <CheckCircle2 size={14} className="text-[var(--success)]" />
                    ) : st.status === "running" ? (
                      <Loader2
                        size={14}
                        className="text-[var(--primary)] animate-spin"
                      />
                    ) : st.status === "failed" ? (
                      <XCircle size={14} className="text-[var(--error)]" />
                    ) : (
                      <Circle
                        size={14}
                        className="text-[var(--muted-foreground)] opacity-40"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-medium truncate ${
                          st.status === "pending"
                            ? "text-[var(--muted-foreground)]"
                            : "text-[var(--foreground)]"
                        }`}
                      >
                        {st.stage}. {st.name}
                      </span>
                      {st.durationMs !== undefined && (
                        <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                          {formatDurationMs(st.durationMs)}
                        </span>
                      )}
                    </div>
                    {st.summary && (
                      <p className="text-[11px] text-[var(--muted-foreground)] truncate mt-0.5">
                        {st.summary}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Live Action Feed */}
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-4 py-2 border-b border-[var(--card-border)] flex items-center justify-between text-[11px] text-[var(--muted-foreground)] surface-subtle">
              <span className="font-medium text-[var(--foreground)]">
                实时操作日志
              </span>
              <span className="font-mono">{liveLogs.length} 条</span>
            </div>
            <div
              ref={logContainerRef}
              className="p-3 flex-1 max-h-[240px] lg:max-h-[290px] overflow-y-auto space-y-1.5 font-mono text-[11px]"
            >
              {liveLogs.length === 0 ? (
                <div className="text-[var(--muted-foreground)] text-center py-6">
                  等待实时事件推送...
                </div>
              ) : (
                liveLogs.slice(-40).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-start gap-1.5 leading-snug"
                  >
                    <span className="text-[var(--muted-foreground)] opacity-60 shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString([], {
                        hour12: false,
                      })}
                    </span>
                    <span
                      className={`break-words ${
                        log.event.type === "live_frame"
                          ? "text-[var(--primary)]"
                          : log.event.type === "stage_completed"
                            ? "text-[var(--success)]"
                            : log.event.type === "stage_failed" ||
                                log.event.type === "run_failed"
                              ? "text-[var(--error)]"
                              : "text-[var(--foreground)]"
                      }`}
                    >
                      {formatEventLine(log)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
