import { useState } from "react";
import {
  CheckCircle2,
  FolderGit2,
  Globe,
  Loader2,
  Play,
  Plus,
  Radar,
  X,
} from "lucide-react";
import type { ProbeTargetResult, ProjectMode } from "@uiguard/core/types";

interface NewProjectPageProps {
  onProjectCreated: (projectId: string, startRun: boolean) => Promise<void>;
  onCancel: () => void;
  showToast: (msg: string) => void;
}

const VIEWPORT_PRESETS = [
  { label: "Desktop 1280×800", width: 1280, height: 800 },
  { label: "Wide 1440×900", width: 1440, height: 900 },
  { label: "Mobile 390×844", width: 390, height: 844 },
];

export function NewProjectPage({
  onProjectCreated,
  onCancel,
  showToast,
}: NewProjectPageProps) {
  const [mode, setMode] = useState<ProjectMode>("url_only");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [targetUrl, setTargetUrl] = useState("http://localhost:5173");
  const [routes, setRoutes] = useState<string[]>(["/"]);
  const [routeInput, setRouteInput] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [sourceDir, setSourceDir] = useState("src");
  const [baseRef, setBaseRef] = useState("main");
  const [viewportW, setViewportW] = useState(1280);
  const [viewportH, setViewportH] = useState(800);
  const [bombadilEnabled, setBombadilEnabled] = useState(true);
  const [bombadilTimeLimit, setBombadilTimeLimit] = useState("20s");
  const [showAuth, setShowAuth] = useState(false);
  const [headersRaw, setHeadersRaw] = useState("");
  const [cookiesRaw, setCookiesRaw] = useState("");

  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeTargetResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const addRoute = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const normalized = clean.startsWith("/") ? clean : `/${clean}`;
    if (!routes.includes(normalized)) {
      setRoutes((prev) => [...prev, normalized]);
    }
    setRouteInput("");
  };

  const removeRoute = (route: string) => {
    setRoutes((prev) => {
      const next = prev.filter((r) => r !== route);
      return next.length > 0 ? next : ["/"];
    });
  };

  const parseHeaders = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of headersRaw.split(/\r?\n/)) {
      const idx = line.indexOf(":");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k && v) out[k] = v;
      }
    }
    return out;
  };

  const handleProbe = async () => {
    if (!targetUrl.trim()) return;
    setProbing(true);
    setProbeResult(null);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/projects/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUrl: targetUrl.trim(),
          headers: parseHeaders(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        probe?: ProbeTargetResult;
        error?: string;
      };
      if (!res.ok || !data.probe) {
        throw new Error(data.error ?? "探测失败");
      }
      setProbeResult(data.probe);
      if (data.probe.reachable) {
        if (!name.trim() && data.probe.title) {
          setName(data.probe.title.slice(0, 48));
        }
        if (data.probe.discoveredRoutes.length > 0) {
          setRoutes((prev) => {
            const merged = new Set([...prev, ...data.probe!.discoveredRoutes]);
            // If only default "/" existed and probe found richer routes, include them
            return Array.from(merged);
          });
        }
        showToast(
          `连通成功 (${data.probe.statusCode ?? 200}, ${data.probe.latencyMs}ms)，发现 ${data.probe.discoveredRoutes.length} 条路由`
        );
      } else {
        showToast(`无法访问目标地址：${data.probe.error ?? "连接失败"}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleSubmit = async (startRun: boolean) => {
    setErrorMsg(null);
    if (!name.trim()) {
      setErrorMsg("请填写项目名称");
      return;
    }
    if (!targetUrl.trim()) {
      setErrorMsg("请填写目标 URL（如 http://localhost:5173 或 https://example.com）");
      return;
    }

    setSubmitting(true);
    try {
      const cookies = cookiesRaw
        .split(/\r?\n/)
        .map((c) => c.trim())
        .filter(Boolean);

      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          mode,
          targetUrl: targetUrl.trim(),
          repoPath: mode === "repo" ? repoPath.trim() || undefined : undefined,
          sourceDir: mode === "repo" ? sourceDir.trim() || undefined : undefined,
          baseRef: mode === "repo" ? baseRef.trim() || "main" : "baseline",
          routes,
          viewport: { width: viewportW, height: viewportH },
          bombadilEnabled,
          bombadilTimeLimit,
          auth: {
            headers: parseHeaders(),
            cookies,
          },
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        project?: { id: string };
        error?: string;
      };
      if (!res.ok || !data.project) {
        throw new Error(data.error ?? `创建项目失败 (${res.status})`);
      }
      await onProjectCreated(data.project.id, startRun);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">新建测试项目</h1>
        <p className="text-xs text-[var(--muted-foreground)] mt-1">
          支持「纯 URL 黑盒测试」与「绑定本地前端源码仓库」两种模式，每个项目拥有独立的视觉基线、忽略区与历史记录。
        </p>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl border tint-error text-xs font-medium">
          {errorMsg}
        </div>
      )}

      {/* Mode Selection Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setMode("url_only")}
          className={`text-left p-4 rounded-xl border transition cursor-pointer ${
            mode === "url_only"
              ? "border-[var(--primary)] bg-[var(--card)] ring-1 ring-[var(--primary)]/30"
              : "border-[var(--border)] bg-[var(--card)]/60 surface-hover"
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <Globe size={16} className="text-[var(--primary)]" />
              <span>纯 URL 黑盒测试</span>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded border tint-primary">
              零源码依赖
            </span>
          </div>
          <p className="text-xs text-[var(--muted-foreground)] mt-2 leading-relaxed">
            直接输入任意线上、测试环境或本地 URL 即可开启 Bombadil 交互探索 + 像素级视觉回归防护，无需本地 Git 仓库。
          </p>
        </button>

        <button
          type="button"
          onClick={() => setMode("repo")}
          className={`text-left p-4 rounded-xl border transition cursor-pointer ${
            mode === "repo"
              ? "border-[var(--primary)] bg-[var(--card)] ring-1 ring-[var(--primary)]/30"
              : "border-[var(--border)] bg-[var(--card)]/60 surface-hover"
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <FolderGit2 size={16} className="text-[var(--primary)]" />
              <span>绑定本地代码仓库</span>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded border tint-muted">
              Git + 依赖分析
            </span>
          </div>
          <p className="text-xs text-[var(--muted-foreground)] mt-2 leading-relaxed">
            关联本地前端仓库后，自动结合 <code className="font-mono">git diff</code> 与静态依赖图识别改动意图并自动生成定制不变量。
          </p>
        </button>
      </section>

      {/* Main Config Card */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--card-border)]">
        {/* Basic Info */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">项目名称 *</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  mode === "url_only" ? "例如：官网落地页 / Staging 巡检" : "例如：Acme Web Console"
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs focus:outline-none focus:border-[var(--primary)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium">项目简介（可选）</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="用途说明或负责团队"
                className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs focus:outline-none focus:border-[var(--primary)]"
              />
            </label>
          </div>

          {/* Target URL + Live Probe */}
          <div className="space-y-1.5">
            <span className="text-xs font-medium block">目标应用 URL *</span>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://your-staging-app.com 或 http://localhost:5173"
                className="flex-1 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
              />
              <button
                type="button"
                disabled={probing}
                onClick={handleProbe}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--secondary)] text-[var(--foreground)] hover:opacity-90 transition cursor-pointer shrink-0 disabled:opacity-50"
              >
                {probing ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Radar size={13} />
                )}
                <span>{probing ? "探测中..." : "探测连通 & 发现路由"}</span>
              </button>
            </div>

            {probeResult && (
              <div
                className={`mt-2 px-3 py-2 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  probeResult.reachable ? "tint-success" : "tint-error"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={13} className="shrink-0" />
                  <span className="truncate">
                    {probeResult.reachable
                      ? `HTTP ${probeResult.statusCode ?? 200} · ${probeResult.latencyMs}ms${
                          probeResult.title ? ` · "${probeResult.title}"` : ""
                        }`
                      : `不可达：${probeResult.error ?? "连接失败"}`}
                  </span>
                </div>
                {probeResult.reachable && probeResult.discoveredRoutes.length > 0 && (
                  <span className="font-mono text-[11px]">
                    已自动填入 {probeResult.discoveredRoutes.length} 条路由
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Routes Chips */}
          <div className="space-y-2">
            <span className="text-xs font-medium block">待验证路由列表</span>
            <div className="flex flex-wrap gap-1.5">
              {routes.map((r) => (
                <span
                  key={r}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--secondary)] text-xs font-mono"
                >
                  <span>{r}</span>
                  <button
                    type="button"
                    onClick={() => removeRoute(r)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--error)] cursor-pointer"
                    aria-label={`移除 ${r}`}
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
                placeholder="输入路径后回车添加，如 /pricing 或 /dashboard"
                className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
              />
              <button
                type="button"
                onClick={() => addRoute(routeInput)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] text-xs surface-hover cursor-pointer"
              >
                <Plus size={12} />
                <span>添加路由</span>
              </button>
            </div>
          </div>
        </div>

        {/* Conditional Repo Settings */}
        {mode === "repo" && (
          <div className="p-5 space-y-4 surface-subtle">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              本地代码仓库与 Git 影响面配置
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium">仓库根目录（留空为当前目录）</span>
                <input
                  value={repoPath}
                  onChange={(e) => setRepoPath(e.target.value)}
                  placeholder="/path/to/your-frontend"
                  className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium">源码目录 (dependency-cruiser)</span>
                <input
                  value={sourceDir}
                  onChange={(e) => setSourceDir(e.target.value)}
                  placeholder="src 或 examples/target-app/src"
                  className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium">Git 对比基线分支</span>
                <input
                  value={baseRef}
                  onChange={(e) => setBaseRef(e.target.value)}
                  placeholder="main"
                  className="w-full px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                />
              </label>
            </div>
          </div>
        )}

        {/* Viewport & Bombadil */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="text-xs font-medium block">截图视口尺寸</span>
              <div className="flex flex-wrap gap-1.5">
                {VIEWPORT_PRESETS.map((vp) => (
                  <button
                    key={vp.label}
                    type="button"
                    onClick={() => {
                      setViewportW(vp.width);
                      setViewportH(vp.height);
                    }}
                    className={`px-2 py-1 rounded-md border text-[11px] font-mono cursor-pointer transition ${
                      viewportW === vp.width && viewportH === vp.height
                        ? "tint-primary"
                        : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    {vp.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 text-xs font-mono">
                <input
                  type="number"
                  value={viewportW}
                  onChange={(e) => setViewportW(Number(e.target.value) || 1280)}
                  className="w-24 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)]"
                />
                <span className="text-[var(--muted-foreground)]">×</span>
                <input
                  type="number"
                  value={viewportH}
                  onChange={(e) => setViewportH(Number(e.target.value) || 800)}
                  className="w-24 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium block">Bombadil 行为探索</span>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={bombadilEnabled}
                  onChange={(e) => setBombadilEnabled(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                <span>开启 Bombadil 自动交互探索与最小复现缩减</span>
              </label>
              {bombadilEnabled && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs text-[var(--muted-foreground)]">
                    探索限时：
                  </span>
                  {["10s", "20s", "30s"].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setBombadilTimeLimit(t)}
                      className={`px-2 py-1 rounded-md border text-xs font-mono cursor-pointer ${
                        bombadilTimeLimit === t
                          ? "tint-primary"
                          : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Optional Auth */}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setShowAuth((v) => !v)}
              className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] underline-offset-4 hover:underline cursor-pointer"
            >
              {showAuth ? "▾ 收起鉴权配置 (Headers / Cookies)" : "▸ 高级选项：配置请求头 / Cookie 鉴权"}
            </button>
            {showAuth && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--muted-foreground)]">
                    自定义 Headers（每行 `Key: Value`）
                  </span>
                  <textarea
                    rows={3}
                    value={headersRaw}
                    onChange={(e) => setHeadersRaw(e.target.value)}
                    placeholder="Authorization: Bearer xxx"
                    className="w-full p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--muted-foreground)]">
                    Cookies（每行 `NAME=VALUE`）
                  </span>
                  <textarea
                    rows={3}
                    value={cookiesRaw}
                    onChange={(e) => setCookiesRaw(e.target.value)}
                    placeholder="session_id=abc123"
                    className="w-full p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Submit Footer */}
        <div className="px-5 py-3.5 surface-subtle flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          >
            取消
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] surface-hover cursor-pointer disabled:opacity-50"
            >
              仅保存项目
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Play size={13} />
              )}
              <span>创建并立即运行首次验证</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
