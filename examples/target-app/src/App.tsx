import { useEffect, useState } from "react";

type Scenario = "baseline" | "race-bug" | "style-regression" | "valid-redesign";
type Page = "dashboard" | "tasks" | "settings";
type Priority = "high" | "low";

interface TaskItem {
  id: string;
  title: string;
  priority: Priority;
  owner: string;
}

const ALL_TASKS: TaskItem[] = [
  { id: "T-101", title: "修复鉴权 Token 静默刷新竞态", priority: "high", owner: "Leon" },
  { id: "T-102", title: "补充暗黑模式次级文案对比度", priority: "low", owner: "Maya" },
  { id: "T-103", title: "优化大列表虚拟滚动内存占用", priority: "high", owner: "Kai" },
  { id: "T-104", title: "导出报表 CSV 增加 UTF-8 BOM", priority: "low", owner: "Nora" },
  { id: "T-105", title: "隔离多标签页本地缓存写入锁", priority: "high", owner: "Leon" },
];

function getInitialScenario(): Scenario {
  const param = new URLSearchParams(window.location.search).get("scenario");
  if (
    param === "race-bug" ||
    param === "style-regression" ||
    param === "valid-redesign" ||
    param === "baseline"
  ) {
    return param;
  }
  return "baseline";
}

function getInitialPage(): Page {
  const path = window.location.pathname;
  if (path.startsWith("/tasks")) return "tasks";
  if (path.startsWith("/settings")) return "settings";
  return "dashboard";
}

export function App() {
  const [scenario] = useState<Scenario>(getInitialScenario);
  const [page, setPage] = useState<Page>(getInitialPage);
  const [activeFilter, setActiveFilter] = useState<"all" | Priority>("all");
  const [visibleTasks, setVisibleTasks] = useState<TaskItem[]>(ALL_TASKS);
  const [isLoading, setIsLoading] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("Acme Engineering");
  const [savedNotice, setSavedNotice] = useState(false);

  const navigate = (next: Page) => {
    setPage(next);
    const search = window.location.search;
    window.history.pushState({}, "", `/${next}${search}`);
  };

  useEffect(() => {
    const onPop = () => setPage(getInitialPage());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Intentional Scenario 1: race condition when switching from slow "all" to fast "high"
  const handleFilterChange = (nextFilter: "all" | Priority) => {
    setActiveFilter(nextFilter);
    setIsLoading(true);

    const filtered =
      nextFilter === "all"
        ? ALL_TASKS
        : ALL_TASKS.filter((t) => t.priority === nextFilter);

    if (scenario === "race-bug") {
      // Deterministic stale-state bug: switching directly from "low" -> "high"
      // forgets to reset the previous filter's cached rows before merging.
      if (activeFilter === "low" && nextFilter === "high") {
        setVisibleTasks([...visibleTasks, ...filtered]);
        setIsLoading(false);
        return;
      }
    }

    // Clean baseline behavior (synchronous / cancellation-safe)
    setVisibleTasks(filtered);
    setIsLoading(false);
  };

  const isStyleRegression = scenario === "style-regression";
  const isValidRedesign = scenario === "valid-redesign";

  return (
    <div
      data-scenario={scenario}
      className={`min-h-screen flex flex-col bg-zinc-950 text-zinc-100 ${
        isStyleRegression ? "scenario-style-regression" : ""
      }`}
    >
      {/* Top Header */}
      <header
        style={{ height: "var(--acme-header-h)" }}
        className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-900/95 px-5 flex items-center justify-between"
      >
        <div className="flex items-center gap-3">
          <div className="w-6 h-6 rounded-md bg-indigo-500 flex items-center justify-center text-xs font-bold">
            A
          </div>
          <span className="text-sm font-semibold tracking-tight">Acme Console</span>
          <span className="text-xs font-mono px-2 py-0.5 rounded border border-zinc-800 bg-zinc-950 text-zinc-400">
            {scenario}
          </span>
        </div>
        <div className="text-xs font-mono text-zinc-400">v2.4.0</div>
      </header>

      {/* Main Layout */}
      <div className="flex flex-1 min-h-0">
        {/* Sidebar: in style-regression, negative top offset clips the first nav item under the taller header */}
        <aside
          className={`w-56 border-r border-zinc-800 bg-zinc-900/50 p-3 space-y-1 shrink-0 ${
            isStyleRegression ? "-mt-6" : ""
          }`}
        >
          <button
            type="button"
            data-nav="dashboard"
            onClick={() => navigate("dashboard")}
            className={`w-full text-left px-3 py-2 rounded-lg text-sm transition cursor-pointer ${
              page === "dashboard"
                ? "bg-zinc-800 text-zinc-100 font-medium"
                : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
            }`}
          >
            概览 Dashboard
          </button>
          <button
            type="button"
            data-nav="tasks"
            onClick={() => navigate("tasks")}
            className={`w-full text-left px-3 py-2 rounded-lg text-sm transition cursor-pointer ${
              page === "tasks"
                ? "bg-zinc-800 text-zinc-100 font-medium"
                : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
            }`}
          >
            任务列表 Tasks
          </button>
          <button
            type="button"
            data-nav="settings"
            onClick={() => navigate("settings")}
            className={`w-full text-left px-3 py-2 rounded-lg text-sm transition cursor-pointer ${
              page === "settings"
                ? "bg-zinc-800 text-zinc-100 font-medium"
                : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
            }`}
          >
            系统设置 Settings
          </button>
        </aside>

        {/* Page Content */}
        <main className="flex-1 p-6 max-w-4xl">
          {page === "dashboard" && (
            <div className="space-y-6">
              <div>
                <h1 className="text-lg font-semibold tracking-tight">工作区概览</h1>
                <p className="text-sm text-zinc-400 mt-1">
                  实时监控发布稳定性与核心业务指标。
                </p>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">周转化率</div>
                  <div className="text-2xl font-mono font-semibold mt-2">24.8%</div>
                </div>
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">活跃开发者</div>
                  <div className="text-2xl font-mono font-semibold mt-2">12,480</div>
                </div>
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">线上回滚率</div>
                  <div className="text-2xl font-mono font-semibold mt-2 text-emerald-400">
                    0.42%
                  </div>
                </div>
              </div>
            </div>
          )}

          {page === "tasks" && (
            <div
              className="space-y-4"
              data-filter-active={activeFilter}
              data-loading={String(isLoading)}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-lg font-semibold tracking-tight">任务列表</h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    按优先级筛选研发任务（当前筛选：{activeFilter}）
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-filter="all"
                    onClick={() => handleFilterChange("all")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      activeFilter === "all"
                        ? "bg-indigo-500 border-indigo-400 text-white"
                        : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800"
                    }`}
                  >
                    全部
                  </button>
                  <button
                    type="button"
                    data-filter="high"
                    onClick={() => handleFilterChange("high")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      activeFilter === "high"
                        ? "bg-indigo-500 border-indigo-400 text-white"
                        : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800"
                    }`}
                  >
                    仅看高优先级
                  </button>
                  <button
                    type="button"
                    data-filter="low"
                    onClick={() => handleFilterChange("low")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      activeFilter === "low"
                        ? "bg-indigo-500 border-indigo-400 text-white"
                        : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800"
                    }`}
                  >
                    低优先级
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 divide-y divide-zinc-800 bg-zinc-900/50">
                {visibleTasks.map((task) => (
                  <div
                    key={task.id}
                    data-row-priority={task.priority}
                    className="px-4 py-3 flex items-center justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-mono text-zinc-500">{task.id}</span>
                      <span className="text-sm text-zinc-100">{task.title}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-zinc-400">{task.owner}</span>
                      <span
                        className={`text-xs font-mono px-2 py-0.5 rounded border ${
                          task.priority === "high"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                            : "border-zinc-700 bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {task.priority}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {page === "settings" && (
            <div className="space-y-5 max-w-lg">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-lg font-semibold tracking-tight">系统设置</h1>
                  <p className="text-sm text-zinc-400 mt-1">管理工作区基础信息与告警配置。</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSavedNotice(true)}
                  className={
                    isValidRedesign
                      ? "px-4 py-2 rounded-full text-xs font-medium bg-indigo-500 text-white shadow-sm hover:bg-indigo-400 transition cursor-pointer"
                      : "px-3 py-1.5 rounded-md text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                  }
                >
                  {isValidRedesign ? "保存新版设置" : "保存"}
                </button>
              </div>

              <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60 space-y-4">
                <label className="block space-y-1.5">
                  <span className="text-xs text-zinc-400">工作区名称</span>
                  <input
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-950 text-sm text-zinc-100"
                  />
                </label>
                {savedNotice && (
                  <div className="text-xs text-emerald-400">✓ 配置已保存</div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
