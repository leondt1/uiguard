import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppWindow,
  Copy,
  Download,
  GitBranch,
  Monitor,
  Moon,
  Play,
  Radio,
  ShieldCheck,
  Sun,
} from "lucide-react";
import {
  formatMcpDiagnostic,
  type HitlStatus,
  type LiveFrameEvent,
  type PipelineEvent,
  type ProofBundle,
  type StageId,
  type VisualDiffItem,
} from "@uiguard/core/types";
import { ExecutiveSummaryCard } from "../components/ExecutiveSummaryCard";
import { IntentDiffViewer } from "../components/IntentDiffViewer";
import { LiveAgentTimeline } from "../components/LiveAgentTimeline";
import {
  INITIAL_STAGE_STATES,
  LiveTestMonitor,
  type LiveStageState,
} from "../components/LiveTestMonitor";
import { ShrunkTracePlayer } from "../components/ShrunkTracePlayer";
import {
  formatVerdictZh,
  isActiveRegression,
  type LiveLogEntry,
  type RunSummary,
  type ThemeMode,
} from "../lib/types";

type TabId = "visual" | "trace" | "agent";

interface RunDetailViewProps {
  runId?: string;
  offlineBundle?: ProofBundle;
  theme?: ThemeMode;
  onCycleTheme?: () => void;
  onNavigate?: (path: string) => void;
  onRunFinished?: () => Promise<void>;
  onBundleLoaded?: (bundle: ProofBundle) => void;
  showToast: (msg: string) => void;
}

export function RunDetailView({
  runId,
  offlineBundle,
  theme = "system",
  onCycleTheme,
  onNavigate,
  onRunFinished,
  onBundleLoaded,
  showToast,
}: RunDetailViewProps) {
  const isOfflineReport = Boolean(offlineBundle);

  const [bundle, setBundle] = useState<ProofBundle | null>(offlineBundle ?? null);
  const [siblingRuns, setSiblingRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(!offlineBundle);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("visual");
  const [isStreaming, setIsStreaming] = useState(false);
  const [liveStatusMsg, setLiveStatusMsg] = useState<string | null>(null);
  const [liveLogs, setLiveLogs] = useState<LiveLogEntry[]>([]);
  const [latestFrame, setLatestFrame] = useState<LiveFrameEvent | null>(null);
  const [capturedFrames, setCapturedFrames] = useState<LiveFrameEvent[]>([]);
  const [frameCount, setFrameCount] = useState(0);
  const [stageStates, setStageStates] = useState<Record<StageId, LiveStageState>>(
    () => ({ ...INITIAL_STAGE_STATES })
  );
  const [liveTargetUrl, setLiveTargetUrl] = useState<string | undefined>(undefined);
  const [showReplayMonitor, setShowReplayMonitor] = useState(false);
  const [headedRerun, setHeadedRerun] = useState(false);
  const sseRef = useRef<EventSource | null>(null);

  const subscribeToRunStream = useCallback(
    (targetRunId: string) => {
      sseRef.current?.close();
      setIsStreaming(true);
      setShowReplayMonitor(false);
      setLiveLogs([]);
      setLatestFrame(null);
      setCapturedFrames([]);
      setFrameCount(0);
      setStageStates({
        1: { ...INITIAL_STAGE_STATES[1] },
        2: { ...INITIAL_STAGE_STATES[2] },
        3: { ...INITIAL_STAGE_STATES[3] },
        4: { ...INITIAL_STAGE_STATES[4] },
        5: { ...INITIAL_STAGE_STATES[5] },
      });

      const es = new EventSource(
        `/api/runs/${encodeURIComponent(targetRunId)}/stream`
      );
      sseRef.current = es;

      const handleEvent = (raw: MessageEvent) => {
        try {
          const evt = JSON.parse(raw.data) as PipelineEvent;
          setLiveLogs((prev) => [
            ...prev.slice(-120),
            {
              id: `${evt.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: evt.timestamp,
              event: evt,
            },
          ]);

          if (evt.type === "run_started") {
            setLiveTargetUrl(evt.targetUrl);
            setLiveStatusMsg(`已启动验证：${evt.targetUrl}`);
          } else if (evt.type === "stage_started") {
            setStageStates((prev) => ({
              ...prev,
              [evt.stage]: {
                stage: evt.stage,
                name: prev[evt.stage]?.name ?? evt.name,
                status: "running",
                summary: evt.message,
              },
            }));
            setLiveStatusMsg(`Stage ${evt.stage}: ${evt.message}`);
          } else if (evt.type === "stage_completed") {
            setStageStates((prev) => ({
              ...prev,
              [evt.stage]: {
                stage: evt.stage,
                name: prev[evt.stage]?.name ?? evt.name,
                status: "completed",
                summary: evt.summary,
                durationMs: evt.durationMs,
                costUsd: evt.costUsd,
              },
            }));
            setLiveStatusMsg(`Stage ${evt.stage}: ${evt.summary}`);
          } else if (evt.type === "stage_failed") {
            setStageStates((prev) => ({
              ...prev,
              [evt.stage]: {
                stage: evt.stage,
                name: prev[evt.stage]?.name ?? evt.name,
                status: "failed",
                summary: evt.error,
              },
            }));
            setLiveStatusMsg(`Stage ${evt.stage} 失败: ${evt.error}`);
          } else if (evt.type === "live_frame") {
            setLatestFrame(evt);
            setFrameCount((c) => c + 1);
            setCapturedFrames((prev) => {
              if (prev.some((f) => f.imageAsset === evt.imageAsset)) return prev;
              return [...prev.slice(-29), evt];
            });
            setLiveStatusMsg(
              evt.source === "bombadil"
                ? `实时画面 · 自动探索 第 ${evt.stepIndex ?? 0} 步：${evt.action}`
                : `实时画面 · ${evt.action}`
            );
          } else if ("message" in evt && evt.message) {
            setLiveStatusMsg(evt.message);
          }

          if (evt.type === "run_completed") {
            setBundle(evt.bundle);
            onBundleLoaded?.(evt.bundle);
            setSiblingRuns((prev) =>
              prev.map((r) =>
                r.id === evt.bundle.runId
                  ? {
                      ...r,
                      status: "completed",
                      overallVerdict: evt.overallVerdict,
                      durationMs: evt.bundle.metrics.durationMs,
                      costUsd: evt.bundle.metrics.tokens.totalUsd,
                    }
                  : r
              )
            );
            setIsStreaming(false);
            setLiveStatusMsg(null);
            setActiveTab("visual");
            es.close();
            void onRunFinished?.();
            showToast(`测试完成：${formatVerdictZh(evt.overallVerdict)}`);
          } else if (evt.type === "run_failed") {
            setIsStreaming(false);
            setLiveStatusMsg(null);
            setErrorMsg(evt.error);
            es.close();
          }
        } catch {
          // ignore malformed SSE payload
        }
      };

      es.addEventListener("pipeline", handleEvent);
      es.onmessage = handleEvent;
      es.onerror = () => {
        setIsStreaming(false);
        es.close();
      };
    },
    [onBundleLoaded, onRunFinished, showToast]
  );

  useEffect(() => {
    if (isOfflineReport || !runId) return;

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setLatestFrame(null);
    setCapturedFrames([]);
    setFrameCount(0);
    setShowReplayMonitor(false);
    sseRef.current?.close();

    const load = async () => {
      try {
        const res = await fetch(`/api/runs/${encodeURIComponent(runId)}`);
        if (!res.ok) {
          // Run may have just been kicked off asynchronously before DB insert completed
          if (res.status === 404) {
            setLoading(false);
            setActiveTab("agent");
            setLiveStatusMsg("正在启动验证管道...");
            subscribeToRunStream(runId);
            return;
          }
          throw new Error(`无法加载 Run ${runId} (${res.status})`);
        }
        const data = (await res.json()) as {
          bundle: ProofBundle;
          status?: string;
        };
        if (cancelled) return;
        setBundle(data.bundle);
        onBundleLoaded?.(data.bundle);
        setLoading(false);

        if (data.status === "running") {
          setActiveTab("agent");
          subscribeToRunStream(runId);
        } else {
          setIsStreaming(false);
        }

        // Load sibling runs for the same project
        const projQuery = data.bundle.projectId
          ? `?projectId=${encodeURIComponent(data.bundle.projectId)}`
          : "";
        fetch(`/api/runs${projQuery}`)
          .then((r) => r.json())
          .then((d: { runs?: RunSummary[] }) => {
            if (!cancelled) setSiblingRuns(d.runs ?? []);
          })
          .catch(() => {});
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      sseRef.current?.close();
    };
  }, [isOfflineReport, runId, subscribeToRunStream]);

  // Global keyboard shortcuts 1 / 2 / 3
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "1") setActiveTab("visual");
      if (e.key === "2") setActiveTab("trace");
      if (e.key === "3") setActiveTab("agent");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleHitlDecision = async (
    route: string,
    decision: Exclude<HitlStatus, "pending">
  ) => {
    if (!bundle || isOfflineReport) return;
    const previous = bundle;
    setBundle({
      ...bundle,
      visualDiffs: bundle.visualDiffs.map((item) =>
        item.route === route ? { ...item, hitlStatus: decision } : item
      ),
    });

    const toastLabels: Record<Exclude<HitlStatus, "pending">, string> = {
      approved_baseline: `已将 ${route} 批准为新基线并写入本地 SQLite`,
      confirmed_bug: `已将 ${route} 标记为回归 Bug`,
      ignored_noise: `已将 ${route} 变化模式记入误报忽略记忆库`,
    };
    showToast(toastLabels[decision]);

    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(bundle.runId)}/decisions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ route, decision }),
        }
      );
      if (!res.ok) throw new Error(`保存 HITL 决策失败 (${res.status})`);
      const data = (await res.json()) as { bundle: ProofBundle };
      setBundle(data.bundle);
      void onRunFinished?.();
    } catch (err) {
      setBundle(previous);
      showToast(err instanceof Error ? err.message : "HITL 决策保存失败");
    }
  };

  const handleAddIgnoreRegion = async (params: {
    route: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    label: string;
  }) => {
    if (!bundle || isOfflineReport) return;
    const viewportKey = bundle.viewport
      ? `${bundle.viewport.width}x${bundle.viewport.height}`
      : "1280x800";
    try {
      const res = await fetch("/api/routes/ignore-regions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...params,
          projectId: bundle.projectId ?? "default",
          viewportKey,
        }),
      });
      if (!res.ok) throw new Error(`保存忽略区失败 (${res.status})`);
      const data = (await res.json()) as {
        region: {
          id: string;
          x1: number;
          y1: number;
          x2: number;
          y2: number;
          label: string;
        };
      };
      setBundle((prev) =>
        prev
          ? {
              ...prev,
              visualDiffs: prev.visualDiffs.map((item) =>
                item.route === params.route
                  ? {
                      ...item,
                      ignoreRegionsApplied: [
                        ...(item.ignoreRegionsApplied ?? []),
                        data.region,
                      ],
                    }
                  : item
              ),
            }
          : prev
      );
      showToast(`已保存忽略区「${params.label}」到 SQLite`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存忽略区失败");
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      showToast("已生成诊断内容（剪贴板权限受限）");
    }
  };

  const handleCopyAllForAgent = () => {
    if (!bundle) return;
    const { summaryText } = formatMcpDiagnostic(bundle, {
      workbenchUrl: window.location.href,
    });
    void copyText(
      summaryText,
      "已复制完整结构化 Proof 诊断摘要（MCP 同款格式）"
    );
  };

  const handleCopyRoutePrompt = (item: VisualDiffItem) => {
    const prompt = [
      `Route: ${item.route} (${item.zone}, ${item.verdict}, diff=${item.diffPercentage.toFixed(2)}%)`,
      `Summary: ${item.aiSummary}`,
      item.suspectedCause ? `Suspected Cause: ${item.suspectedCause}` : "",
      item.suggestedFix ? `Fix Prompt: ${item.suggestedFix}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    void copyText(prompt, `已复制 ${item.route} 回归诊断与修复建议`);
  };

  const handleCopyTracePrompt = () => {
    if (!bundle) return;
    const stepsText = bundle.bombadil.shrunkSteps
      .map((s) => `${s.index}. (+${s.timestampMs}ms) ${s.action}`)
      .join("\n");
    const prompt = [
      `Bombadil Invariant Violation: ${bundle.bombadil.violatedProperty ?? "invariant"}`,
      `Root Cause: ${bundle.bombadil.aiRootCause ?? "See reproduction steps"}`,
      bundle.bombadil.suggestedFix ? `Fix: ${bundle.bombadil.suggestedFix}` : "",
      `Minimal Reproduction (${bundle.bombadil.shrunkSteps.length} steps):`,
      stepsText,
    ]
      .filter(Boolean)
      .join("\n");
    void copyText(
      prompt,
      `已复制 ${bundle.bombadil.shrunkSteps.length} 步最小复现路径与根因`
    );
  };

  const handleExportHtml = async () => {
    if (!bundle || isOfflineReport) return;
    showToast("正在生成单文件离线 PR 报告...");
    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(bundle.runId)}/export`,
        { method: "POST" }
      );
      if (!res.ok) throw new Error(`导出失败 (${res.status})`);
      const data = (await res.json()) as {
        outPath: string;
        sizeBytes: number;
        downloadUrl: string;
      };
      const a = document.createElement("a");
      a.href = data.downloadUrl;
      a.download = `uiguard-${bundle.runId}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(
        `已生成离线报告 (${Math.round(data.sizeBytes / 1024)} KB): ${data.outPath}`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导出失败");
    }
  };

  const handleTriggerRerun = async () => {
    if (isOfflineReport || isStreaming) return;
    try {
      setLiveStatusMsg("正在启动新一轮验证管道...");
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: bundle?.projectId ?? "default",
          headed: headedRerun,
        }),
      });
      if (!res.ok) throw new Error(`触发验证失败 (${res.status})`);
      const data = (await res.json()) as { runId: string };
      if (onNavigate) {
        onNavigate(`/runs/${encodeURIComponent(data.runId)}`);
      } else {
        setActiveTab("agent");
        subscribeToRunStream(data.runId);
      }
    } catch (err) {
      setLiveStatusMsg(null);
      showToast(err instanceof Error ? err.message : "触发验证失败");
    }
  };

  const activeRegressionsCount =
    bundle?.visualDiffs.filter(isActiveRegression).length ?? 0;
  const shrunkStepsCount = bundle?.bombadil.shrunkSteps.length ?? 0;
  const stagesCount = bundle?.stages?.length ?? 5;

  const content = (
    <div className="space-y-5">
      {/* Contextual Action Strip (in live multi-page mode) */}
      {!isOfflineReport && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {bundle && (
              <>
                <span className="inline-flex items-center gap-1.5 text-xs font-mono px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]">
                  <GitBranch size={12} />
                  <span>{bundle.git.branch}</span>
                  <span className="opacity-60">→ {bundle.git.baseRef}</span>
                </span>
                <span className="text-xs font-mono text-[var(--muted-foreground)]">
                  {bundle.git.commitSha}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {siblingRuns.length > 1 && onNavigate && (
              <select
                aria-label="切换历史运行"
                value={bundle?.runId ?? runId ?? ""}
                onChange={(e) => {
                  if (e.target.value) {
                    onNavigate(`/runs/${encodeURIComponent(e.target.value)}`);
                  }
                }}
                className="max-w-[230px] truncate px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] cursor-pointer"
              >
                {siblingRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id}（{formatVerdictZh(r.overallVerdict)}）
                  </option>
                ))}
              </select>
            )}

            {bundle && (
              <button
                type="button"
                onClick={handleCopyAllForAgent}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] surface-hover transition cursor-pointer"
              >
                <Copy size={13} />
                <span>复制诊断给 AI 助手</span>
              </button>
            )}

            {!isStreaming && capturedFrames.length > 0 && (
              <button
                type="button"
                onClick={() => setShowReplayMonitor((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border tint-primary transition cursor-pointer"
              >
                <Radio size={13} />
                <span>
                  {showReplayMonitor
                    ? "收起直播回放"
                    : `回看直播画面 (${frameCount} 帧)`}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setHeadedRerun((v) => !v)}
              title="勾选后重新验证将同时弹出本机真实 Chrome 窗口"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition cursor-pointer ${
                headedRerun
                  ? "tint-primary"
                  : "border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] surface-hover"
              }`}
            >
              <AppWindow size={13} />
              <span>{headedRerun ? "可视 Chrome: 开" : "可视 Chrome"}</span>
            </button>

            <button
              type="button"
              onClick={handleTriggerRerun}
              disabled={isStreaming}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] surface-hover transition cursor-pointer disabled:opacity-50"
            >
              <Play size={13} />
              <span>{isStreaming ? "运行中..." : "重新验证"}</span>
            </button>

            {bundle && (
              <button
                type="button"
                onClick={handleExportHtml}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 transition cursor-pointer"
              >
                <Download size={13} />
                <span>导出离线报告</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!isOfflineReport && (isStreaming || (showReplayMonitor && capturedFrames.length > 0)) && (
        <LiveTestMonitor
          isStreaming={isStreaming}
          latestFrame={latestFrame}
          capturedFrames={capturedFrames}
          frameCount={frameCount}
          stageStates={stageStates}
          liveLogs={liveLogs}
          liveStatusMsg={liveStatusMsg}
          targetUrl={liveTargetUrl ?? bundle?.targetUrl}
          viewport={bundle?.viewport}
          onHide={() => setShowReplayMonitor(false)}
        />
      )}

      {loading ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-10 text-center text-sm text-[var(--muted-foreground)]">
          正在加载 UIGuard 验证结果...
        </div>
      ) : errorMsg ? (
        <div className="rounded-xl border tint-error p-6 text-sm">
          加载失败：{errorMsg}
        </div>
      ) : !bundle ? (
        isStreaming ? null : (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-10 text-center text-xs text-[var(--muted-foreground)]">
            未找到该运行记录。
          </div>
        )
      ) : (
        <>
          <ExecutiveSummaryCard
            bundle={bundle}
            isOfflineReport={isOfflineReport}
            isStreaming={isStreaming}
          />

          {/* Workspace View Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-x-auto whitespace-nowrap max-w-full">
              <button
                type="button"
                onClick={() => setActiveTab("visual")}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-2 cursor-pointer ${
                  activeTab === "visual"
                    ? "bg-[var(--secondary)] text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }`}
              >
                <span>视觉回归甄别</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-xs font-mono tabular-nums border ${
                    activeRegressionsCount > 0 ? "tint-error" : "tint-success"
                  }`}
                >
                  {activeRegressionsCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("trace")}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-2 cursor-pointer ${
                  activeTab === "trace"
                    ? "bg-[var(--secondary)] text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }`}
              >
                <span>问题复现回放</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-xs font-mono tabular-nums border ${
                    bundle.bombadil.status === "violated"
                      ? "tint-error"
                      : "tint-success"
                  }`}
                >
                  {bundle.bombadil.status === "violated"
                    ? `${shrunkStepsCount} 步`
                    : "通过"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("agent")}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-2 cursor-pointer ${
                  activeTab === "agent"
                    ? "bg-[var(--secondary)] text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }`}
              >
                <span>执行过程与规则</span>
                <span className="px-1.5 py-0.5 rounded-full text-xs font-mono tabular-nums border tint-muted">
                  {stagesCount} 步
                </span>
              </button>
            </div>

            <div className="text-xs text-[var(--muted-foreground)] flex items-center gap-2 shrink-0 whitespace-nowrap">
              <span>被测网址：</span>
              <code className="font-mono px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--card)]">
                {bundle.targetUrl ?? "http://localhost:5173"}
              </code>
              {bundle.viewport && (
                <span className="hidden md:inline font-mono">
                  {bundle.viewport.width}×{bundle.viewport.height}
                </span>
              )}
            </div>
          </div>

          {activeTab === "visual" && (
            <IntentDiffViewer
              bundle={bundle}
              isOfflineReport={isOfflineReport}
              onHitlDecision={handleHitlDecision}
              onAddIgnoreRegion={handleAddIgnoreRegion}
              onCopyRoutePrompt={handleCopyRoutePrompt}
            />
          )}

          {activeTab === "trace" && (
            <ShrunkTracePlayer
              bundle={bundle}
              onCopyTracePrompt={handleCopyTracePrompt}
            />
          )}

          {activeTab === "agent" && (
            <LiveAgentTimeline bundle={bundle} liveLogs={liveLogs} />
          )}
        </>
      )}
    </div>
  );

  // Offline single-file HTML report uses clean standalone chrome without multi-project sidebar
  if (isOfflineReport) {
    return (
      <div className="min-h-screen flex flex-col">
        <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--background)]/95 backdrop-blur">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] flex items-center justify-center shrink-0 shadow-sm">
                <ShieldCheck size={16} strokeWidth={2.2} />
              </div>
              <span className="font-semibold tracking-tight text-sm whitespace-nowrap">
                UIGuard
              </span>
              {bundle && (
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-mono px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]">
                  <GitBranch size={12} />
                  <span>{bundle.git.branch}</span>
                  <span className="opacity-60">→ {bundle.git.baseRef}</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onCycleTheme && (
                <button
                  type="button"
                  onClick={onCycleTheme}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] cursor-pointer"
                >
                  {theme === "dark" ? (
                    <Moon size={14} />
                  ) : theme === "light" ? (
                    <Sun size={14} />
                  ) : (
                    <Monitor size={14} />
                  )}
                </button>
              )}
              {bundle && (
                <button
                  type="button"
                  onClick={handleCopyAllForAgent}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] cursor-pointer"
                >
                  <Copy size={13} />
                  <span>复制给 Coding Agent</span>
                </button>
              )}
            </div>
          </div>
        </header>
        <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 flex-1">
          {content}
        </main>
      </div>
    );
  }

  return content;
}
