import { useEffect, useState } from "react";
import { Brain, EyeOff, Image as ImageIcon, Trash2 } from "lucide-react";
import {
  resolveAssetSrc,
  type BaselineItem,
  type HitlMemoryItem,
  type IgnoreRegionItem,
  type ProjectWithStats,
} from "../lib/types";

interface ProjectBaselinesPageProps {
  project: ProjectWithStats;
  onNavigate: (path: string) => void;
  onChanged: () => Promise<void>;
  showToast: (msg: string) => void;
}

export function ProjectBaselinesPage({
  project,
  onNavigate,
  onChanged,
  showToast,
}: ProjectBaselinesPageProps) {
  const [baselines, setBaselines] = useState<BaselineItem[]>([]);
  const [ignores, setIgnores] = useState<IgnoreRegionItem[]>([]);
  const [memories, setMemories] = useState<HitlMemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<"baselines" | "ignores" | "memories">(
    "baselines"
  );

  const loadAll = async () => {
    setLoading(true);
    try {
      const [bRes, iRes, mRes] = await Promise.all([
        fetch(`/api/projects/${encodeURIComponent(project.id)}/baselines`).then(
          (r) => r.json()
        ),
        fetch(
          `/api/routes/ignore-regions?projectId=${encodeURIComponent(project.id)}`
        ).then((r) => r.json()),
        fetch(
          `/api/projects/${encodeURIComponent(project.id)}/hitl-memories`
        ).then((r) => r.json()),
      ]);
      setBaselines(bRes.baselines ?? []);
      setIgnores(iRes.regions ?? []);
      setMemories(mRes.decisions ?? []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [project.id]);

  const deleteBaseline = async (id: string, route: string) => {
    const res = await fetch(`/api/baselines/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setBaselines((prev) => prev.filter((b) => b.id !== id));
      await onChanged();
      showToast(`已重置 ${route} 的视觉基线（下次运行将重新采集初始基线）`);
    }
  };

  const deleteIgnore = async (id: string) => {
    const res = await fetch(`/api/routes/ignore-regions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setIgnores((prev) => prev.filter((i) => i.id !== id));
      await onChanged();
      showToast("已删除该动态忽略区");
    }
  };

  const deleteMemory = async (id: string) => {
    const res = await fetch(`/api/hitl-memories/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMemories((prev) => prev.filter((m) => m.id !== id));
      showToast("已移除该条 HITL 记忆");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            {project.name} · 视觉基线与忽略区
          </h1>
          <p className="text-xs text-[var(--muted-foreground)] mt-1">
            管理该项目的历史基准图、动态忽略区域，以及你之前的人工复核记录（AI 后续判断会自动参考）。
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-xl border border-[var(--border)] bg-[var(--card)] text-xs">
          <button
            type="button"
            onClick={() => setSubTab("baselines")}
            className={`px-3 py-1.5 rounded-lg font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "baselines"
                ? "bg-[var(--secondary)] text-[var(--foreground)]"
                : "text-[var(--muted-foreground)]"
            }`}
          >
            <ImageIcon size={13} />
            <span>基线 ({baselines.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("ignores")}
            className={`px-3 py-1.5 rounded-lg font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "ignores"
                ? "bg-[var(--secondary)] text-[var(--foreground)]"
                : "text-[var(--muted-foreground)]"
            }`}
          >
            <EyeOff size={13} />
            <span>忽略区 ({ignores.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("memories")}
            className={`px-3 py-1.5 rounded-lg font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "memories"
                ? "bg-[var(--secondary)] text-[var(--foreground)]"
                : "text-[var(--muted-foreground)]"
            }`}
          >
            <Brain size={13} />
            <span>人工复核记忆 ({memories.length})</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-xs text-[var(--muted-foreground)]">
          正在加载资产...
        </div>
      ) : subTab === "baselines" ? (
        baselines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center space-y-2">
            <div className="text-sm font-medium">暂无视觉基线</div>
            <p className="text-xs text-[var(--muted-foreground)]">
              运行一次验证后，系统会自动为每条路由生成初始基线图。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {baselines.map((b) => (
              <div
                key={b.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden flex flex-col"
              >
                <div className="px-4 py-2.5 border-b border-[var(--card-border)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <code className="text-xs font-mono font-semibold truncate">
                      {b.route}
                    </code>
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded border tint-muted shrink-0">
                      {b.viewportKey}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteBaseline(b.id, b.route)}
                    title="重置基线"
                    className="p-1 rounded hover:text-[var(--error)] text-[var(--muted-foreground)] cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div className="p-3 checkerboard">
                  <img
                    src={resolveAssetSrc(b.imagePath)}
                    alt={`Baseline ${b.route}`}
                    className="w-full h-44 object-cover object-top rounded-lg border border-[var(--border)]"
                  />
                </div>

                <div className="px-4 py-2.5 border-t border-[var(--card-border)] surface-subtle flex items-center justify-between text-[11px] text-[var(--muted-foreground)] font-mono">
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(`/runs/${encodeURIComponent(b.approvedFromRunId)}`)
                    }
                    className="hover:text-[var(--primary)] truncate cursor-pointer"
                  >
                    来源: {b.approvedFromRunId}
                  </button>
                  <span className="shrink-0">
                    {new Date(b.updatedAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )
      ) : subTab === "ignores" ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
          {ignores.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--muted-foreground)]">
              暂无动态忽略区。你可以在单次运行结果的视觉对比画布上点击「框选忽略区」直接绘制并保存。
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--card-border)] surface-subtle text-[var(--muted-foreground)]">
                  <th className="py-2.5 px-4 font-medium">路由</th>
                  <th className="py-2.5 px-4 font-medium">标签</th>
                  <th className="py-2.5 px-4 font-medium">坐标区域 (px)</th>
                  <th className="py-2.5 px-4 font-medium">视口</th>
                  <th className="py-2.5 px-4 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--card-border)]">
                {ignores.map((reg) => (
                  <tr key={reg.id}>
                    <td className="py-2.5 px-4 font-mono">{reg.route}</td>
                    <td className="py-2.5 px-4 font-medium">{reg.label}</td>
                    <td className="py-2.5 px-4 font-mono text-[var(--muted-foreground)]">
                      ({reg.x1}, {reg.y1}) → ({reg.x2}, {reg.y2})
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[var(--muted-foreground)]">
                      {reg.viewportKey}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => deleteIgnore(reg.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border)] hover:text-[var(--error)] cursor-pointer"
                      >
                        <Trash2 size={12} />
                        <span>删除</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
          {memories.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--muted-foreground)]">
              暂无人工复核记忆。每次你在结果页点击「批准为新基准图 / 确认为页面问题 / 记为动态噪音」都会自动保存在此，供后续 AI 判断参考。
            </div>
          ) : (
            <div className="divide-y divide-[var(--card-border)]">
              {memories.map((m) => (
                <div
                  key={m.id}
                  className="p-4 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono font-semibold">{m.route}</code>
                      <span
                        className={`px-2 py-0.5 rounded-full border font-mono text-[11px] ${
                          m.decision === "approved_baseline"
                            ? "tint-success"
                            : m.decision === "confirmed_bug"
                              ? "tint-error"
                              : "tint-muted"
                        }`}
                      >
                        {m.decision === "approved_baseline"
                          ? "已设为基准图"
                          : m.decision === "confirmed_bug"
                            ? "确认为问题"
                            : "标记为噪音"}
                      </span>
                      <span className="font-mono text-[var(--muted-foreground)]">
                        {new Date(m.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {(m.reason || m.patternFingerprint) && (
                      <p className="text-[var(--muted-foreground)] break-words">
                        {m.reason || m.patternFingerprint}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteMemory(m.id)}
                    className="p-1.5 rounded border border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--error)] cursor-pointer shrink-0"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
