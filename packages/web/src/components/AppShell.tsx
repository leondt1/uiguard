import { useState, type ReactNode } from "react";
import {
  FolderGit2,
  Globe,
  History,
  Image as ImageIcon,
  LayoutGrid,
  Menu,
  Monitor,
  Moon,
  Plug,
  Plus,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import type {
  AppRoute,
  ProjectWithStats,
  SystemStatus,
  ThemeMode,
} from "../lib/types";

interface AppShellProps {
  route: AppRoute;
  projects: ProjectWithStats[];
  activeProjectId?: string;
  systemStatus: SystemStatus | null;
  theme: ThemeMode;
  onCycleTheme: () => void;
  onNavigate: (path: string) => void;
  headerRight?: ReactNode;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  children: ReactNode;
}

function verdictDotClass(verdict?: string): string {
  if (verdict === "PASS") return "bg-[var(--success)]";
  if (verdict === "REGRESSION_DETECTED" || verdict === "ENV_ERROR") {
    return "bg-[var(--error)]";
  }
  if (verdict === "NEEDS_REVIEW") return "bg-[var(--warning)]";
  return "bg-[var(--muted-foreground)]/40";
}

export function AppShell({
  route,
  projects,
  activeProjectId,
  systemStatus,
  theme,
  onCycleTheme,
  onNavigate,
  headerRight,
  breadcrumbs,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const go = (path: string) => {
    setMobileOpen(false);
    onNavigate(path);
  };

  const hasApiKey = Boolean(
    systemStatus?.apiKeys.openai ||
      systemStatus?.apiKeys.anthropic ||
      systemStatus?.apiKeys.google
  );

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className="h-14 px-4 border-b border-[var(--border)] flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => go("/")}
          className="flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <div className="w-7 h-7 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] flex items-center justify-center shadow-sm">
            <ShieldCheck size={16} strokeWidth={2.2} />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight">UIGuard</div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              本地测试工作台
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          aria-label="关闭侧栏"
        >
          <X size={16} />
        </button>
      </div>

      {/* Primary New Project CTA */}
      <div className="p-3 border-b border-[var(--card-border)]">
        <button
          type="button"
          onClick={() => go("/projects/new")}
          className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
            route.page === "new_project"
              ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90"
          }`}
        >
          <Plus size={14} />
          <span>新建测试项目</span>
        </button>
      </div>

      {/* Global Navigation */}
      <nav className="p-2.5 space-y-1 border-b border-[var(--card-border)]">
        <button
          type="button"
          onClick={() => go("/")}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
            route.page === "home"
              ? "bg-[var(--secondary)] text-[var(--foreground)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
          }`}
        >
          <LayoutGrid size={14} />
          <span>项目总览</span>
          <span className="ml-auto font-mono text-[11px] opacity-70">
            {projects.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => go("/integrations")}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
            route.page === "integrations"
              ? "bg-[var(--secondary)] text-[var(--foreground)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
          }`}
        >
          <Plug size={14} />
          <span>MCP 与系统接入</span>
        </button>
      </nav>

      {/* Multi-Project Switcher & Contextual Sub-nav */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
        <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          测试项目 ({projects.length})
        </div>

        {projects.length === 0 ? (
          <div className="px-2.5 py-3 text-xs text-[var(--muted-foreground)]">
            暂无项目，点击上方「新建测试项目」开始。
          </div>
        ) : (
          projects.map((proj) => {
            const isSelected = activeProjectId === proj.id;
            return (
              <div key={proj.id} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => go(`/projects/${encodeURIComponent(proj.id)}`)}
                  className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs transition cursor-pointer ${
                    isSelected
                      ? "bg-[var(--secondary)] text-[var(--foreground)] font-medium"
                      : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${verdictDotClass(
                      proj.stats.latestRun?.overallVerdict
                    )}`}
                  />
                  <span className="truncate flex-1 text-left">{proj.name}</span>
                  <span
                    title={proj.mode === "url_only" ? "纯网址黑盒测试" : "绑定代码仓库"}
                    className="text-[10px] px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] shrink-0 inline-flex items-center gap-1"
                  >
                    {proj.mode === "url_only" ? (
                      <>
                        <Globe size={10} />
                        <span>网址</span>
                      </>
                    ) : (
                      <>
                        <FolderGit2 size={10} />
                        <span>仓库</span>
                      </>
                    )}
                  </span>
                </button>

                {isSelected && (
                  <div className="pl-5 pr-1 py-0.5 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => go(`/projects/${encodeURIComponent(proj.id)}`)}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs transition cursor-pointer ${
                        route.page === "project_runs" || route.page === "run_detail"
                          ? "text-[var(--foreground)] bg-[var(--background)] font-medium border border-[var(--border)]"
                          : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                      }`}
                    >
                      <History size={13} />
                      <span>运行记录</span>
                      <span className="ml-auto font-mono text-[11px] opacity-70">
                        {proj.stats.runCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        go(`/projects/${encodeURIComponent(proj.id)}/baselines`)
                      }
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs transition cursor-pointer ${
                        route.page === "project_baselines"
                          ? "text-[var(--foreground)] bg-[var(--background)] font-medium border border-[var(--border)]"
                          : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                      }`}
                    >
                      <ImageIcon size={13} />
                      <span>基线与忽略区</span>
                      <span className="ml-auto font-mono text-[11px] opacity-70">
                        {proj.stats.baselineCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        go(`/projects/${encodeURIComponent(proj.id)}/settings`)
                      }
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs transition cursor-pointer ${
                        route.page === "project_settings"
                          ? "text-[var(--foreground)] bg-[var(--background)] font-medium border border-[var(--border)]"
                          : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                      }`}
                    >
                      <Settings size={13} />
                      <span>项目配置</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer status & theme */}
      <div className="p-3 border-t border-[var(--border)] flex items-center justify-between gap-2 text-xs text-[var(--muted-foreground)] shrink-0">
        <button
          type="button"
          onClick={() => go("/integrations")}
          className="flex items-center gap-2 min-w-0 hover:text-[var(--foreground)] cursor-pointer"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              hasApiKey ? "bg-[var(--success)]" : "bg-[var(--warning)]"
            }`}
          />
          <span className="truncate font-mono text-[11px]">
            {systemStatus?.defaultModels.vision.id ?? "gpt-6.2-sol"}
          </span>
        </button>

        <button
          type="button"
          onClick={onCycleTheme}
          title={`切换主题（当前：${
            theme === "dark" ? "深色" : theme === "light" ? "浅色" : "跟随系统"
          }）`}
          className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover transition cursor-pointer shrink-0"
        >
          {theme === "dark" ? (
            <Moon size={13} />
          ) : theme === "light" ? (
            <Sun size={13} />
          ) : (
            <Monitor size={13} />
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--background)] text-[var(--foreground)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[var(--border)] bg-[var(--sidebar)] z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-64 max-w-[85vw] bg-[var(--sidebar)] border-r border-[var(--border)] flex flex-col z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Chrome */}
        <header className="sticky top-0 z-20 h-14 border-b border-[var(--border)] bg-[var(--background)]/95 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
              aria-label="打开导航"
            >
              <Menu size={15} />
            </button>

            <nav className="flex items-center gap-1.5 text-xs min-w-0 overflow-hidden">
              {(breadcrumbs ?? [{ label: "项目总览" }]).map((crumb, idx, arr) => {
                const isLast = idx === arr.length - 1;
                return (
                  <div key={idx} className="flex items-center gap-1.5 min-w-0">
                    {idx > 0 && (
                      <span className="text-[var(--muted-foreground)] opacity-60">
                        /
                      </span>
                    )}
                    {crumb.href && !isLast ? (
                      <button
                        type="button"
                        onClick={() => go(crumb.href!)}
                        className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] truncate cursor-pointer"
                      >
                        {crumb.label}
                      </button>
                    ) : (
                      <span className="font-medium text-[var(--foreground)] truncate">
                        {crumb.label}
                      </span>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">{headerRight}</div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
