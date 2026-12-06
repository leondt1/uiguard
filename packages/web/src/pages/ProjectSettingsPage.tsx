import { useState } from "react";
import { Plus, Save, Trash2, X } from "lucide-react";
import type { ProjectMode } from "@uiguard/core/types";
import type { ProjectWithStats } from "../lib/types";

interface ProjectSettingsPageProps {
  project: ProjectWithStats;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
  showToast: (msg: string) => void;
}

export function ProjectSettingsPage({
  project,
  onSaved,
  onDeleted,
  showToast,
}: ProjectSettingsPageProps) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [mode, setMode] = useState<ProjectMode>(project.mode);
  const [targetUrl, setTargetUrl] = useState(project.targetUrl);
  const [repoPath, setRepoPath] = useState(project.repoPath ?? "");
  const [sourceDir, setSourceDir] = useState(project.sourceDir ?? "");
  const [baseRef, setBaseRef] = useState(project.baseRef);
  const [routes, setRoutes] = useState<string[]>(project.routes);
  const [routeInput, setRouteInput] = useState("");
  const [viewportW, setViewportW] = useState(project.viewport.width);
  const [viewportH, setViewportH] = useState(project.viewport.height);
  const [bombadilEnabled, setBombadilEnabled] = useState(project.bombadilEnabled);
  const [bombadilTimeLimit, setBombadilTimeLimit] = useState(
    project.bombadilTimeLimit
  );
  const [plannerProvider, setPlannerProvider] = useState(
    project.models.planner.provider
  );
  const [plannerModel, setPlannerModel] = useState(project.models.planner.id);
  const [visionProvider, setVisionProvider] = useState(
    project.models.vision.provider
  );
  const [visionModel, setVisionModel] = useState(project.models.vision.id);
  const [headersRaw, setHeadersRaw] = useState(
    Object.entries(project.auth.headers ?? {})
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n")
  );
  const [cookiesRaw, setCookiesRaw] = useState(
    (project.auth.cookies ?? []).join("\n")
  );

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const addRoute = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const normalized = clean.startsWith("/") ? clean : `/${clean}`;
    if (!routes.includes(normalized)) {
      setRoutes((prev) => [...prev, normalized]);
    }
    setRouteInput("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const headers: Record<string, string> = {};
      for (const line of headersRaw.split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx > 0) {
          const k = line.slice(0, idx).trim();
          const v = line.slice(idx + 1).trim();
          if (k && v) headers[k] = v;
        }
      }
      const cookies = cookiesRaw
        .split(/\r?\n/)
        .map((c) => c.trim())
        .filter(Boolean);

      const res = await fetch(
        `/api/projects/${encodeURIComponent(project.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() || null,
            mode,
            targetUrl: targetUrl.trim(),
            repoPath: mode === "repo" ? repoPath.trim() || null : null,
            sourceDir: mode === "repo" ? sourceDir.trim() || null : null,
            baseRef: baseRef.trim() || "main",
            routes,
            viewport: { width: viewportW, height: viewportH },
            bombadilEnabled,
            bombadilTimeLimit,
            auth: { headers, cookies },
            models: {
              planner: { provider: plannerProvider.trim(), id: plannerModel.trim() },
              vision: { provider: visionProvider.trim(), id: visionModel.trim() },
            },
          }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `保存失败 (${res.status})`);
      }
      await onSaved();
      showToast("项目配置已保存到本地 SQLite");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await onDeleted();
      showToast(`已删除项目 ${project.name}`);
    } else {
      showToast("删除项目失败");
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">
          {project.name} · 项目配置
        </h1>
        <p className="text-xs text-[var(--muted-foreground)] mt-1">
          所有修改即时写入本地 SQLite，下一次运行验证立即生效。
        </p>
      </div>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--card-border)]">
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">项目名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">项目模式</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as ProjectMode)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs"
              >
                <option value="url_only">纯 URL 黑盒测试 (url_only)</option>
                <option value="repo">绑定本地代码仓库 (repo)</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium">简介</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium">目标 URL</span>
            <input
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
            />
          </label>

          {mode === "repo" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium">仓库路径</span>
                <input
                  value={repoPath}
                  onChange={(e) => setRepoPath(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium">源码目录</span>
                <input
                  value={sourceDir}
                  onChange={(e) => setSourceDir(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium">Base Ref</span>
                <input
                  value={baseRef}
                  onChange={(e) => setBaseRef(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
            </div>
          )}

          {/* Routes */}
          <div className="space-y-2">
            <span className="text-xs font-medium block">核心路由列表</span>
            <div className="flex flex-wrap gap-1.5">
              {routes.map((r) => (
                <span
                  key={r}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--secondary)] text-xs font-mono"
                >
                  <span>{r}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setRoutes((prev) =>
                        prev.length > 1 ? prev.filter((x) => x !== r) : prev
                      )
                    }
                    className="text-[var(--muted-foreground)] hover:text-[var(--error)] cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={routeInput}
                onChange={(e) => setRouteInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addRoute(routeInput);
                  }
                }}
                placeholder="新增路由路径"
                className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => addRoute(routeInput)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border)] text-xs surface-hover cursor-pointer"
              >
                <Plus size={12} />
                <span>添加</span>
              </button>
            </div>
          </div>
        </div>

        {/* Viewport, Bombadil, Models */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1">
              <span className="text-xs font-medium">视口宽度</span>
              <input
                type="number"
                value={viewportW}
                onChange={(e) => setViewportW(Number(e.target.value) || 1280)}
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">视口高度</span>
              <input
                type="number"
                value={viewportH}
                onChange={(e) => setViewportH(Number(e.target.value) || 800)}
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Bombadil 时限</span>
              <input
                value={bombadilTimeLimit}
                onChange={(e) => setBombadilTimeLimit(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={bombadilEnabled}
              onChange={(e) => setBombadilEnabled(e.target.checked)}
              className="accent-[var(--primary)]"
            />
            <span>启用 Bombadil 自动交互探索与最小复现</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <span className="text-xs font-medium block">
                规则规划模型 (Stage 2 · pi-agent-core)
              </span>
              <div className="flex gap-2">
                <input
                  value={plannerProvider}
                  onChange={(e) => setPlannerProvider(e.target.value)}
                  className="w-28 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
                <input
                  value={plannerModel}
                  onChange={(e) => setPlannerModel(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <span className="text-xs font-medium block">
                多模态看图模型 (Stage 4 · pi-ai)
              </span>
              <div className="flex gap-2">
                <input
                  value={visionProvider}
                  onChange={(e) => setVisionProvider(e.target.value)}
                  className="w-28 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
                <input
                  value={visionModel}
                  onChange={(e) => setVisionModel(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <label className="block space-y-1">
              <span className="text-xs text-[var(--muted-foreground)]">
                Headers (`Key: Value` 每行一条)
              </span>
              <textarea
                rows={3}
                value={headersRaw}
                onChange={(e) => setHeadersRaw(e.target.value)}
                className="w-full p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[var(--muted-foreground)]">
                Cookies (`NAME=VALUE` 每行一条)
              </span>
              <textarea
                rows={3}
                value={cookiesRaw}
                onChange={(e) => setCookiesRaw(e.target.value)}
                className="w-full p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
              />
            </label>
          </div>
        </div>

        <div className="px-5 py-3.5 surface-subtle flex items-center justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <Save size={13} />
            <span>{saving ? "保存中..." : "保存配置"}</span>
          </button>
        </div>
      </section>

      {/* Danger Zone */}
      <section className="rounded-xl border border-[var(--error)]/30 bg-[var(--card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-[var(--error)]">删除项目</div>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            将同时删除该项目在本地 SQLite 中的运行记录、基线索引、忽略区与 HITL 记忆，不可撤销。
          </p>
        </div>

        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border tint-error cursor-pointer"
          >
            <Trash2 size={13} />
            <span>删除该项目</span>
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border)] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--error)] text-white cursor-pointer"
            >
              确认永久删除
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
