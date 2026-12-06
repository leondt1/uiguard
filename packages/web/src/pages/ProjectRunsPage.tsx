import { useEffect, useState } from "react";
import {
  ArrowRight,
  Download,
  FolderGit2,
  Globe,
  Image as ImageIcon,
  Play,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import {
  formatDurationMs,
  type ProjectWithStats,
  type RunSummary,
} from "../lib/types";

interface ProjectRunsPageProps {
  project: ProjectWithStats;
  onNavigate: (path: string) => void;
  onLaunchRun: (payload: {
    projectId: string;
    mode: "quick" | "full";
    routes?: string[];
    expectedRoutes?: string[];
    intent?: string;
    scenario?: string;
    skipBombadil?: boolean;
    headed?: boolean;
  }) => Promise<void>;
  showToast: (msg: string) => void;
}

function verdictBadge(verdict: string): { text: string; className: string } {
  switch (verdict) {
    case "PASS":
      return { text: "全部通过", className: "tint-success" };
    case "REGRESSION_DETECTED":
      return { text: "发现问题", className: "tint-error" };
    case "NEEDS_REVIEW":
      return { text: "待复核", className: "tint-warning" };
    case "ENV_ERROR":
      return { text: "运行异常", className: "tint-error" };
    default:
      return { text: verdict, className: "tint-error" };
  }
}

export function ProjectRunsPage({
  project,
  onNavigate,
  onLaunchRun,
  showToast,
}: ProjectRunsPageProps) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [verdictFilter, setVerdictFilter] = useState<string>("ALL");
  const [showLauncher, setShowLauncher] = useState(false);

  // Launcher form state
  const [runMode, setRunMode] = useState<"full" | "quick">("full");
  const [selectedRoutes, setSelectedRoutes] = useState<string[]>(project.routes);
  const [expectedRoutes, setExpectedRoutes] = useState<string[]>([]);
  const [intent, setIntent] = useState("");
  const [scenario, setScenario] = useState("");
  const [skipBombadil, setSkipBombadil] = useState(!project.bombadilEnabled);
  const [headed, setHeaded] = useState(false);
  const [launching, setLaunching] = useState(false);

  useEffect(() => {
    setSelectedRoutes(project.routes);
    setSkipBombadil(!project.bombadilEnabled);
  }, [project.id, project.routes, project.bombadilEnabled]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/runs?projectId=${encodeURIComponent(project.id)}`)
      .then((r) => r.json())
      .then((data: { runs?: RunSummary[] }) => {
        if (active) {
          setRuns(data.runs ?? []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project.id]);

  const filteredRuns = runs.filter((r) =>
    verdictFilter === "ALL" ? true : r.overallVerdict === verdictFilter
  );

  const toggleRoute = (r: string) => {
    setSelectedRoutes((prev) =>
      prev.includes(r)
        ? prev.length > 1
          ? prev.filter((x) => x !== r)
          : prev
        : [...prev, r]
    );
  };

  const toggleExpected = (r: string) => {
    setExpectedRoutes((prev) =>
      prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]
    );
  };

  const handleExport = async (runId: string) => {
    showToast("正在生成离线 PR 报告...");
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/export`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("导出失败");
      const data = (await res.json()) as { sizeBytes: number; downloadUrl: string };
      const a = document.createElement("a");
      a.href = data.downloadUrl;
      a.download = `uiguard-${runId}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(`已生成离线报告 (${Math.round(data.sizeBytes / 1024)} KB)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导出失败");
    }
  };

  const handleStartCustomRun = async () => {
    setLaunching(true);
    try {
      await onLaunchRun({
        projectId: project.id,
        mode: runMode,
        routes: selectedRoutes,
        expectedRoutes: expectedRoutes.length > 0 ? expectedRoutes : undefined,
        intent: intent.trim() || undefined,
        scenario: scenario.trim() || undefined,
        skipBombadil,
        headed,
      });
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Project Header */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--card-border)]">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight">
                {project.name}
              </h1>
              <span
                className={`inline-flex items-center gap-1 text-xs font-mono px-2 py-0.5 rounded border ${
                  project.mode === "url_only" ? "tint-primary" : "tint-muted"
                }`}
              >
                {project.mode === "url_only" ? (
                  <>
                    <Globe size={11} />
                    <span>纯 URL 黑盒测试</span>
                  </>
                ) : (
                  <>
                    <FolderGit2 size={11} />
                    <span>代码仓库 ({project.baseRef})</span>
                  </>
                )}
              </span>
              <code className="text-xs font-mono px-2 py-0.5 rounded border border-[var(--border)] surface-subtle text-[var(--muted-foreground)]">
                {project.targetUrl}
              </code>
              <span className="text-xs font-mono text-[var(--muted-foreground)]">
                {project.viewport.width}×{project.viewport.height}
              </span>
            </div>
            {project.description && (
              <p className="text-xs text-[var(--muted-foreground)]">
                {project.description}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                onNavigate(`/projects/${encodeURIComponent(project.id)}/baselines`)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--card)] surface-hover cursor-pointer"
            >
              <ImageIcon size={13} />
              <span>基线与忽略区 ({project.stats.baselineCount})</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate(`/projects/${encodeURIComponent(project.id)}/settings`)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--card)] surface-hover cursor-pointer"
            >
              <Settings size={13} />
              <span>配置</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLauncher((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer"
            >
              <Play size={13} />
              <span>发起新验证</span>
            </button>
          </div>
        </div>

        {/* Project KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[var(--card-border)] surface-subtle">
          <div className="px-4 py-3">
            <div className="text-xs text-[var(--muted-foreground)]">验证总次数</div>
            <div className="mt-0.5 text-base font-semibold font-mono tabular-nums">
              {project.stats.runCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs text-[var(--muted-foreground)]">通过率</div>
            <div className="mt-0.5 text-base font-semibold font-mono tabular-nums">
              {project.stats.runCount > 0 ? `${project.stats.passRate}%` : "—"}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs text-[var(--muted-foreground)]">
              视觉基线 / 忽略区
            </div>
            <div className="mt-0.5 text-base font-semibold font-mono tabular-nums">
              {project.stats.baselineCount} / {project.stats.ignoreRegionCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs text-[var(--muted-foreground)]">累计 AI 消耗</div>
            <div className="mt-0.5 text-base font-semibold font-mono tabular-nums">
              ${project.stats.totalCostUsd.toFixed(4)}
            </div>
          </div>
        </div>
      </section>

      {/* Expandable Run Launcher Panel */}
      {showLauncher && (
        <section className="rounded-xl border border-[var(--primary)]/40 bg-[var(--card)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <SlidersHorizontal size={15} className="text-[var(--primary)]" />
              <span>自定义本次验证参数</span>
            </div>
            <span className="text-xs text-[var(--muted-foreground)]">
              启动后自动打开实时画面直播，边跑边看
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="text-xs font-medium block">验证模式与引擎</span>
              <div className="flex items-center gap-2">
                {(["full", "quick"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRunMode(m)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      runMode === m
                        ? "tint-primary"
                        : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    {m === "full" ? "完整模式（深度交互探索 + 全页面对比）" : "快速模式（12 秒轻量验证）"}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={skipBombadil}
                  onChange={(e) => setSkipBombadil(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                <span>仅跑页面视觉对比（跳过自动交互探索，速度更快）</span>
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={headed}
                  onChange={(e) => setHeaded(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                <span>同时弹出本机 Chrome 实体窗口（默认已在页面内实时直播画面）</span>
              </label>
            </div>

            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium">
                  本次改动意图描述（辅助 AI 甄别预期改动 vs 回归）
                </span>
                <input
                  value={intent}
                  onChange={(e) => setIntent(e.target.value)}
                  placeholder="例如：更新设置页保存按钮样式 / 巡检线上首页"
                  className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[var(--muted-foreground)]">
                  演示场景切换参数（仅演练站点需要，真实项目留空即可）
                </span>
                <input
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value)}
                  placeholder="例如：v1-baseline / v2-pr-candidate / v3-pr-fixed"
                  className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium">选择本次要测的路由（点击右侧标记为「预期改动区」）：</div>
            <div className="flex flex-wrap gap-2">
              {project.routes.map((r) => {
                const checked = selectedRoutes.includes(r);
                const isExp = expectedRoutes.includes(r);
                return (
                  <div
                    key={r}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-mono ${
                      checked
                        ? "border-[var(--primary)]/40 bg-[var(--secondary)]"
                        : "border-[var(--border)] opacity-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleRoute(r)}
                      className="accent-[var(--primary)] cursor-pointer"
                    />
                    <span>{r}</span>
                    {checked && (
                      <button
                        type="button"
                        onClick={() => toggleExpected(r)}
                        className={`ml-1 px-1.5 py-0.5 rounded text-[10px] border cursor-pointer ${
                          isExp ? "tint-primary" : "tint-muted"
                        }`}
                      >
                        {isExp ? "预期改动" : "防回归"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--card-border)]">
            <button
              type="button"
              onClick={() => setShowLauncher(false)}
              className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border)] bg-[var(--card)] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={launching}
              onClick={handleStartCustomRun}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer disabled:opacity-50"
            >
              <Play size={12} />
              <span>{launching ? "启动中..." : "开始运行验证"}</span>
            </button>
          </div>
        </section>
      )}

      {/* Runs History Table */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--card-border)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold">验证运行历史</span>
          <div className="inline-flex items-center p-0.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs">
            {(
              [
                ["ALL", "全部"],
                ["PASS", "通过"],
                ["REGRESSION_DETECTED", "发现回归"],
                ["ENV_ERROR", "异常"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setVerdictFilter(val)}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  verdictFilter === val
                    ? "bg-[var(--secondary)] text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-[var(--muted-foreground)]">
            正在加载运行记录...
          </div>
        ) : filteredRuns.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-medium">暂无运行记录</div>
            <p className="text-xs text-[var(--muted-foreground)]">
              点击上方「发起新验证」建立初始视觉基线并运行首轮探索。
            </p>
            <button
              type="button"
              onClick={() => setShowLauncher(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] cursor-pointer"
            >
              <Play size={12} />
              <span>立即发起首次验证</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--card-border)] surface-subtle text-[var(--muted-foreground)]">
                  <th className="py-2.5 px-4 font-medium">测试编号</th>
                  <th className="py-2.5 px-4 font-medium">结论</th>
                  <th className="py-2.5 px-4 font-medium">分支 / 来源</th>
                  <th className="py-2.5 px-4 font-medium">耗时</th>
                  <th className="py-2.5 px-4 font-medium">AI 费用</th>
                  <th className="py-2.5 px-4 font-medium">时间</th>
                  <th className="py-2.5 px-4 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--card-border)]">
                {filteredRuns.map((run) => {
                  const badge = verdictBadge(run.overallVerdict);
                  return (
                    <tr
                      key={run.id}
                      onClick={() => onNavigate(`/runs/${encodeURIComponent(run.id)}`)}
                      className="surface-hover cursor-pointer transition"
                    >
                      <td className="py-3 px-4 font-mono font-medium text-[var(--foreground)]">
                        {run.id}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium ${badge.className}`}
                        >
                          {run.status === "running" ? "运行中" : badge.text}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--muted-foreground)]">
                        {run.branch} · {run.commitSha}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[var(--muted-foreground)]">
                        {formatDurationMs(run.durationMs)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums">
                        ${run.costUsd.toFixed(4)}
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--muted-foreground)]">
                        {new Date(run.createdAt).toLocaleString()}
                      </td>
                      <td
                        className="py-3 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleExport(run.id)}
                            title="导出单文件 PR 报告"
                            className="p-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                          >
                            <Download size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate(`/runs/${encodeURIComponent(run.id)}`)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--secondary)] text-[var(--foreground)] font-medium cursor-pointer"
                          >
                            <span>查看</span>
                            <ArrowRight size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
