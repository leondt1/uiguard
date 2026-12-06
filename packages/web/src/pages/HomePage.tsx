import { useState } from "react";
import {
  ArrowRight,
  FolderGit2,
  Globe,
  Play,
  Plus,
  Settings,
  ShieldCheck,
} from "lucide-react";
import type { ProjectWithStats, SystemStatus } from "../lib/types";

interface HomePageProps {
  projects: ProjectWithStats[];
  systemStatus: SystemStatus | null;
  onNavigate: (path: string) => void;
  onQuickRun: (projectId: string) => Promise<void>;
}

function verdictPill(verdict?: string): { label: string; className: string } {
  switch (verdict) {
    case "PASS":
      return { label: "最近通过", className: "tint-success" };
    case "REGRESSION_DETECTED":
      return { label: "发现回归", className: "tint-error" };
    case "NEEDS_REVIEW":
      return { label: "待复核", className: "tint-warning" };
    case "ENV_ERROR":
      return { label: "运行异常", className: "tint-error" };
    default:
      return { label: "尚未验证", className: "tint-muted" };
  }
}

export function HomePage({
  projects,
  systemStatus,
  onNavigate,
  onQuickRun,
}: HomePageProps) {
  const [filterMode, setFilterMode] = useState<"all" | "url_only" | "repo">("all");
  const [launchingId, setLaunchingId] = useState<string | null>(null);

  const filtered = projects.filter((p) =>
    filterMode === "all" ? true : p.mode === filterMode
  );

  const totalRuns =
    systemStatus?.summary.totalRuns ??
    projects.reduce((s, p) => s + p.stats.runCount, 0);
  const totalPassed =
    systemStatus?.summary.totalPassed ??
    projects.reduce((s, p) => s + p.stats.passedCount, 0);
  const overallPassRate =
    totalRuns > 0 ? Math.round((totalPassed / totalRuns) * 100) : 0;
  const totalCost =
    systemStatus?.summary.totalCostUsd ??
    projects.reduce((s, p) => s + p.stats.totalCostUsd, 0);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">项目总览</h1>
          <p className="text-xs text-[var(--muted-foreground)] mt-1">
            管理所有前端源码仓库与纯 URL 黑盒测试目标，追踪视觉防回归与 Bombadil 行为不变量状态。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate("/projects/new")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 transition cursor-pointer"
          >
            <Plus size={14} />
            <span>新建测试项目</span>
          </button>
        </div>
      </div>

      {/* Global KPI Strip */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[var(--card-border)]">
          <div className="p-4">
            <div className="text-xs text-[var(--muted-foreground)]">已接入项目</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold font-mono tabular-nums">
                {projects.length}
              </span>
              <span className="text-xs text-[var(--muted-foreground)]">
                {projects.filter((p) => p.mode === "url_only").length} 黑盒 ·{" "}
                {projects.filter((p) => p.mode === "repo").length} 仓库
              </span>
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-[var(--muted-foreground)]">累计验证运行</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold font-mono tabular-nums">
                {totalRuns}
              </span>
              <span className="text-xs text-[var(--success)] font-mono">
                {totalPassed} 通过
              </span>
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-[var(--muted-foreground)]">整体通过率</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold font-mono tabular-nums">
                {totalRuns > 0 ? `${overallPassRate}%` : "—"}
              </span>
              <span className="text-xs text-[var(--muted-foreground)]">
                本地零 Token 核
              </span>
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-[var(--muted-foreground)]">
              累计 AI 消耗 (pi-ai)
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold font-mono tabular-nums">
                ${totalCost.toFixed(4)}
              </span>
              <span className="text-xs font-mono text-[var(--muted-foreground)]">
                {systemStatus?.defaultModels.vision.id ?? "gpt-6.2-sol"}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl border border-[var(--border)] bg-[var(--card)] text-xs">
          {(
            [
              ["all", "全部项目"],
              ["url_only", "纯 URL 黑盒"],
              ["repo", "代码仓库"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterMode(id)}
              className={`px-3 py-1 rounded-lg font-medium transition cursor-pointer ${
                filterMode === id
                  ? "bg-[var(--secondary)] text-[var(--foreground)]"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <span className="text-xs text-[var(--muted-foreground)] font-mono">
          显示 {filtered.length} / {projects.length} 个项目
        </span>
      </div>

      {/* Empty Onboarding State or Project Cards */}
      {filtered.length === 0 ? (
        <section className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl border border-[var(--border)] surface-subtle flex items-center justify-center mx-auto text-[var(--primary)]">
            <ShieldCheck size={20} />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold">还没有匹配条件的测试项目</h2>
            <p className="text-xs text-[var(--muted-foreground)] max-w-md mx-auto leading-relaxed">
              你可以直接输入任意在线或本地 URL 发起「纯 URL 黑盒测试」，也可以绑定本地前端代码仓库开启 Git Diff 变更意图分区。
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate("/projects/new")}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer"
            >
              <Plus size={14} />
              <span>创建第一个测试项目</span>
            </button>
          </div>
        </section>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((proj) => {
            const pill = verdictPill(proj.stats.latestRun?.overallVerdict);
            return (
              <div
                key={proj.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--card)] flex flex-col justify-between overflow-hidden hover:border-[var(--primary)]/50 transition"
              >
                <div className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold truncate">
                          {proj.name}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                            proj.mode === "url_only"
                              ? "tint-primary"
                              : "tint-muted"
                          }`}
                        >
                          {proj.mode === "url_only" ? (
                            <>
                              <Globe size={10} />
                              <span>纯 URL 黑盒</span>
                            </>
                          ) : (
                            <>
                              <FolderGit2 size={10} />
                              <span>代码仓库</span>
                            </>
                          )}
                        </span>
                      </div>
                      <code className="block text-xs font-mono text-[var(--muted-foreground)] truncate mt-1">
                        {proj.targetUrl}
                      </code>
                    </div>

                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full border font-medium shrink-0 ${pill.className}`}
                    >
                      {pill.label}
                    </span>
                  </div>

                  {proj.description && (
                    <p className="text-xs text-[var(--muted-foreground)] line-clamp-2">
                      {proj.description}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {proj.routes.slice(0, 4).map((r) => (
                      <span
                        key={r}
                        className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-[var(--border)] surface-subtle text-[var(--muted-foreground)]"
                      >
                        {r}
                      </span>
                    ))}
                    {proj.routes.length > 4 && (
                      <span className="text-[11px] font-mono text-[var(--muted-foreground)] px-1 py-0.5">
                        +{proj.routes.length - 4}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--card-border)] text-xs">
                    <div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        运行 / 通过率
                      </div>
                      <div className="font-mono tabular-nums font-medium mt-0.5">
                        {proj.stats.runCount} 次 ·{" "}
                        {proj.stats.runCount > 0 ? `${proj.stats.passRate}%` : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        视觉基线
                      </div>
                      <div className="font-mono tabular-nums font-medium mt-0.5">
                        {proj.stats.baselineCount} 张
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        累计费用
                      </div>
                      <div className="font-mono tabular-nums font-medium mt-0.5">
                        ${proj.stats.totalCostUsd.toFixed(4)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="px-4 py-2.5 border-t border-[var(--card-border)] surface-subtle flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={launchingId === proj.id}
                      onClick={async () => {
                        setLaunchingId(proj.id);
                        try {
                          await onQuickRun(proj.id);
                        } finally {
                          setLaunchingId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer disabled:opacity-50"
                    >
                      <Play size={11} />
                      <span>{launchingId === proj.id ? "启动中..." : "立即验证"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onNavigate(`/projects/${encodeURIComponent(proj.id)}/settings`)
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover cursor-pointer"
                    >
                      <Settings size={11} />
                      <span>配置</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(`/projects/${encodeURIComponent(proj.id)}`)
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--foreground)] hover:text-[var(--primary)] cursor-pointer"
                  >
                    <span>进入项目</span>
                    <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
