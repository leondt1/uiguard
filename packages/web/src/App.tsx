import { useCallback, useEffect, useRef, useState } from "react";
import type { ProofBundle } from "@uiguard/core/types";
import { AppShell } from "./components/AppShell";
import {
  parseAppRoute,
  type AppRoute,
  type ProjectWithStats,
  type SystemStatus,
  type ThemeMode,
} from "./lib/types";
import { HomePage } from "./pages/HomePage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectBaselinesPage } from "./pages/ProjectBaselinesPage";
import { ProjectRunsPage } from "./pages/ProjectRunsPage";
import { ProjectSettingsPage } from "./pages/ProjectSettingsPage";
import { RunDetailView } from "./pages/RunDetailView";

export function App() {
  const offlineReport =
    typeof window !== "undefined" ? window.__UIGUARD_REPORT__ : undefined;

  const [route, setRoute] = useState<AppRoute>(() =>
    parseAppRoute(window.location.pathname)
  );
  const [projects, setProjects] = useState<ProjectWithStats[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [activeRunProjectId, setActiveRunProjectId] = useState<string | undefined>(
    undefined
  );
  const [loadingProjects, setLoadingProjects] = useState<boolean>(!offlineReport);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("uiguard-theme");
    return saved === "dark" || saved === "light" ? saved : "system";
  });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 3000);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") {
      root.removeAttribute("data-theme");
    } else {
      root.setAttribute("data-theme", theme);
    }
    localStorage.setItem("uiguard-theme", theme);
  }, [theme]);

  const cycleTheme = useCallback(() => {
    setTheme((prev) =>
      prev === "system" ? "dark" : prev === "dark" ? "light" : "system"
    );
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
    setRoute(parseAppRoute(path));
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(parseAppRoute(window.location.pathname));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const refreshGlobalData = useCallback(async () => {
    if (offlineReport) return;
    try {
      const [projRes, sysRes] = await Promise.all([
        fetch("/api/projects").then((r) => r.json()),
        fetch("/api/system/status").then((r) => r.json()),
      ]);
      setProjects(projRes.projects ?? []);
      setSystemStatus(sysRes.ok ? sysRes : null);
    } catch {
      // ignore transient errors
    } finally {
      setLoadingProjects(false);
    }
  }, [offlineReport]);

  useEffect(() => {
    void refreshGlobalData();
  }, [refreshGlobalData]);

  const launchRun = useCallback(
    async (payload: {
      projectId: string;
      mode?: "quick" | "full";
      routes?: string[];
      expectedRoutes?: string[];
      intent?: string;
      scenario?: string;
      skipBombadil?: boolean;
      headed?: boolean;
    }) => {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(err.error ?? `启动验证失败 (${res.status})`);
        return;
      }
      const data = (await res.json()) as { runId: string };
      setActiveRunProjectId(payload.projectId);
      navigate(`/runs/${encodeURIComponent(data.runId)}`);
      void refreshGlobalData();
    },
    [navigate, refreshGlobalData, showToast]
  );

  // Offline single-file HTML report mode: render clean standalone RunDetailView
  if (offlineReport) {
    return (
      <>
        <RunDetailView
          offlineBundle={offlineReport}
          theme={theme}
          onCycleTheme={cycleTheme}
          showToast={showToast}
        />
        {toastMsg && (
          <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-lg text-xs font-medium text-[var(--foreground)]">
            <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
            <span>{toastMsg}</span>
          </div>
        )}
      </>
    );
  }

  const activeProjectId =
    route.page === "project_runs" ||
    route.page === "project_baselines" ||
    route.page === "project_settings"
      ? route.projectId
      : route.page === "run_detail"
        ? activeRunProjectId
        : undefined;

  const activeProject = projects.find((p) => p.id === activeProjectId);

  const buildBreadcrumbs = (): Array<{ label: string; href?: string }> => {
    switch (route.page) {
      case "home":
        return [{ label: "项目总览" }];
      case "new_project":
        return [
          { label: "项目总览", href: "/" },
          { label: "新建测试项目" },
        ];
      case "integrations":
        return [
          { label: "项目总览", href: "/" },
          { label: "MCP 与系统接入" },
        ];
      case "project_runs":
        return [
          { label: "项目总览", href: "/" },
          { label: activeProject?.name ?? route.projectId },
          { label: "运行记录" },
        ];
      case "project_baselines":
        return [
          { label: "项目总览", href: "/" },
          {
            label: activeProject?.name ?? route.projectId,
            href: `/projects/${encodeURIComponent(route.projectId)}`,
          },
          { label: "基线与忽略区" },
        ];
      case "project_settings":
        return [
          { label: "项目总览", href: "/" },
          {
            label: activeProject?.name ?? route.projectId,
            href: `/projects/${encodeURIComponent(route.projectId)}`,
          },
          { label: "项目配置" },
        ];
      case "run_detail":
        return [
          { label: "项目总览", href: "/" },
          ...(activeProject
            ? [
                {
                  label: activeProject.name,
                  href: `/projects/${encodeURIComponent(activeProject.id)}`,
                },
              ]
            : []),
          { label: `测试记录 #${route.runId}` },
        ];
    }
  };

  const handleBundleLoaded = useCallback((b: ProofBundle) => {
    if (b.projectId) {
      setActiveRunProjectId(b.projectId);
    }
  }, []);

  return (
    <>
      <AppShell
        route={route}
        projects={projects}
        activeProjectId={activeProjectId}
        systemStatus={systemStatus}
        theme={theme}
        onCycleTheme={cycleTheme}
        onNavigate={navigate}
        breadcrumbs={buildBreadcrumbs()}
      >
        {loadingProjects && route.page !== "run_detail" ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-10 text-center text-xs text-[var(--muted-foreground)]">
            正在加载 UIGuard 工作台...
          </div>
        ) : route.page === "home" ? (
          <HomePage
            projects={projects}
            systemStatus={systemStatus}
            onNavigate={navigate}
            onQuickRun={async (projectId) => {
              await launchRun({ projectId, mode: "full" });
            }}
          />
        ) : route.page === "new_project" ? (
          <NewProjectPage
            showToast={showToast}
            onCancel={() => navigate("/")}
            onProjectCreated={async (projectId, startRun) => {
              await refreshGlobalData();
              showToast("测试项目已创建");
              if (startRun) {
                await launchRun({ projectId, mode: "full" });
              } else {
                navigate(`/projects/${encodeURIComponent(projectId)}`);
              }
            }}
          />
        ) : route.page === "integrations" ? (
          <IntegrationsPage systemStatus={systemStatus} showToast={showToast} />
        ) : route.page === "run_detail" ? (
          <RunDetailView
            runId={route.runId}
            theme={theme}
            onCycleTheme={cycleTheme}
            onNavigate={navigate}
            onRunFinished={refreshGlobalData}
            onBundleLoaded={handleBundleLoaded}
            showToast={showToast}
          />
        ) : !activeProject ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-10 text-center space-y-3">
            <div className="text-sm font-semibold">未找到该项目</div>
            <button
              type="button"
              onClick={() => navigate("/")}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] cursor-pointer"
            >
              返回项目总览
            </button>
          </div>
        ) : route.page === "project_runs" ? (
          <ProjectRunsPage
            project={activeProject}
            onNavigate={navigate}
            onLaunchRun={launchRun}
            showToast={showToast}
          />
        ) : route.page === "project_baselines" ? (
          <ProjectBaselinesPage
            project={activeProject}
            onNavigate={navigate}
            onChanged={refreshGlobalData}
            showToast={showToast}
          />
        ) : (
          <ProjectSettingsPage
            project={activeProject}
            onSaved={refreshGlobalData}
            onDeleted={async () => {
              await refreshGlobalData();
              navigate("/");
            }}
            showToast={showToast}
          />
        )}
      </AppShell>

      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-lg text-xs font-medium text-[var(--foreground)]">
          <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
          <span>{toastMsg}</span>
        </div>
      )}
    </>
  );
}
