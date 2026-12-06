import { useEffect, useState } from "react";

type Scenario = "v1-baseline" | "v2-pr-candidate" | "v3-pr-fixed";
type Page = "dashboard" | "orders" | "billing" | "team" | "settings";
type OrderStatus = "paid" | "failed" | "refunded";
type OrderFilter = "all" | OrderStatus;

interface OrderItem {
  id: string;
  customer: string;
  plan: string;
  amount: string;
  status: OrderStatus;
  createdAt: string;
}

interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: "Owner" | "Admin" | "Engineer";
  mfaEnabled: boolean;
}

const ALL_ORDERS: OrderItem[] = [
  { id: "ORD-9041", customer: "Linear Labs", plan: "Enterprise", amount: "$299.00", status: "paid", createdAt: "2026-12-06 10:12" },
  { id: "ORD-9042", customer: "PixelForge AI", plan: "Pro", amount: "$99.00", status: "failed", createdAt: "2026-12-06 10:25" },
  { id: "ORD-9043", customer: "Nebula Data", plan: "Pro", amount: "$99.00", status: "paid", createdAt: "2026-12-06 11:03" },
  { id: "ORD-9044", customer: "Arcane Studio", plan: "Starter", amount: "$29.00", status: "refunded", createdAt: "2026-12-06 11:40" },
  { id: "ORD-9045", customer: "Kite Commerce", plan: "Enterprise", amount: "$299.00", status: "paid", createdAt: "2026-12-06 12:18" },
  { id: "ORD-9046", customer: "Orbit Robotics", plan: "Pro", amount: "$99.00", status: "failed", createdAt: "2026-12-06 13:05" },
  { id: "ORD-9047", customer: "Flux Creative", plan: "Starter", amount: "$29.00", status: "refunded", createdAt: "2026-12-06 13:44" },
  { id: "ORD-9048", customer: "Helix Cloud", plan: "Pro", amount: "$99.00", status: "paid", createdAt: "2026-12-06 14:19" },
];

const TEAM_MEMBERS: TeamMember[] = [
  { id: "M-01", name: "Leon Chen", email: "leon@novacloud.dev", role: "Owner", mfaEnabled: true },
  { id: "M-02", name: "Maya Lin", email: "maya@novacloud.dev", role: "Admin", mfaEnabled: true },
  { id: "M-03", name: "Kai Zhang", email: "kai@novacloud.dev", role: "Engineer", mfaEnabled: true },
  { id: "M-04", name: "Nora Wu", email: "nora@novacloud.dev", role: "Engineer", mfaEnabled: true },
  { id: "M-05", name: "Ethan Park", email: "ethan@novacloud.dev", role: "Engineer", mfaEnabled: false },
];

const MONTHLY_REVENUE = [
  { month: "Jun", value: 78 },
  { month: "Jul", value: 86 },
  { month: "Aug", value: 94 },
  { month: "Sep", value: 102 },
  { month: "Oct", value: 112 },
  { month: "Nov", value: 121 },
  { month: "Dec", value: 128 },
];

const TELEMETRY_BY_SCENARIO: Record<Scenario, { syncedAt: string; nodes: number }> = {
  "v1-baseline": { syncedAt: "09:00:00", nodes: 142 },
  "v2-pr-candidate": { syncedAt: "14:32:18", nodes: 149 },
  "v3-pr-fixed": { syncedAt: "14:46:05", nodes: 153 },
};

function getInitialScenario(): Scenario {
  const param = new URLSearchParams(window.location.search).get("scenario");
  if (
    param === "v1-baseline" ||
    param === "v2-pr-candidate" ||
    param === "v3-pr-fixed"
  ) {
    return param;
  }
  return "v1-baseline";
}

function getInitialPage(): Page {
  const path = window.location.pathname;
  if (path.startsWith("/orders")) return "orders";
  if (path.startsWith("/billing")) return "billing";
  if (path.startsWith("/team")) return "team";
  if (path.startsWith("/settings")) return "settings";
  return "dashboard";
}

const STATUS_META: Record<OrderStatus, { label: string; cls: string }> = {
  paid: {
    label: "已支付",
    cls: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  },
  failed: {
    label: "支付失败",
    cls: "border-rose-500/35 bg-rose-500/10 text-rose-300",
  },
  refunded: {
    label: "已退款",
    cls: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  },
};

export function App() {
  const [scenario] = useState<Scenario>(getInitialScenario);
  const [page, setPage] = useState<Page>(getInitialPage);

  // /orders filter state
  // Business invariant: whenever data-orders-filter !== "all", every rendered
  // [data-order-status] row MUST match the active filter value.
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("all");
  const [visibleOrders, setVisibleOrders] = useState<OrderItem[]>(ALL_ORDERS);

  // /billing state
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [selectedPlan, setSelectedPlan] = useState<string>("Pro");

  // /settings state
  const [workspaceName, setWorkspaceName] = useState("NovaCloud Production");
  const [webhookUrl, setWebhookUrl] = useState("https://hooks.novacloud.dev/v2/billing-events");
  const [alertOnFailure, setAlertOnFailure] = useState(true);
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

  const handleOrderFilterChange = (nextFilter: OrderFilter) => {
    const prevFilter = orderFilter;
    setOrderFilter(nextFilter);

    const filtered =
      nextFilter === "all"
        ? ALL_ORDERS
        : ALL_ORDERS.filter((o) => o.status === nextFilter);

    // Subtle stale-cache race bug in v2-pr-candidate:
    // Switching from "paid" or "refunded" directly to "failed" merges stale rows
    // from the previous filter instead of replacing them cleanly.
    if (
      scenario === "v2-pr-candidate" &&
      nextFilter === "failed" &&
      (prevFilter === "paid" || prevFilter === "refunded")
    ) {
      setVisibleOrders([...visibleOrders, ...filtered]);
      return;
    }

    setVisibleOrders(filtered);
  };

  const isBillingRedesigned =
    scenario === "v2-pr-candidate" || scenario === "v3-pr-fixed";
  const isSettingsRegressed = scenario === "v2-pr-candidate";
  const telemetry = TELEMETRY_BY_SCENARIO[scenario];

  const navItems: Array<{ id: Page; label: string; sub: string }> = [
    { id: "dashboard", label: "经营总览", sub: "Dashboard" },
    { id: "orders", label: "支付流水", sub: "Orders" },
    { id: "billing", label: "订阅与定价", sub: "Billing" },
    { id: "team", label: "团队权限", sub: "Team" },
    { id: "settings", label: "系统设置", sub: "Settings" },
  ];

  return (
    <div
      data-scenario={scenario}
      className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100"
    >
      {/* Top Header — intentionally pixel-identical across all scenarios */}
      <header className="h-14 sticky top-0 z-20 border-b border-zinc-800/90 bg-zinc-950/95 px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-lg bg-indigo-500 flex items-center justify-center text-xs font-bold text-white shadow-sm">
            N
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-tight text-zinc-100">
              NovaCloud Console
            </span>
            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-zinc-800 bg-zinc-900 text-zinc-400">
              Production
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span className="font-mono">ap-east-1</span>
          <span className="w-px h-3.5 bg-zinc-800" />
          <span className="font-mono text-zinc-300">v3.2.0</span>
        </div>
      </header>

      {/* Main Shell */}
      <div className="flex flex-1 min-h-0">
        {/* Left Navigation */}
        <aside className="w-56 border-r border-zinc-800/90 bg-zinc-900/40 p-3 flex flex-col justify-between shrink-0">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-nav={item.id}
                  onClick={() => navigate(item.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm flex items-center justify-between transition cursor-pointer ${
                    active
                      ? "bg-zinc-800/90 text-zinc-100 font-medium"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/40"
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="text-[11px] font-mono opacity-60">{item.sub}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70 space-y-1">
            <div className="text-[11px] text-zinc-400">当前套餐</div>
            <div className="text-xs font-semibold text-zinc-100">
              NovaCloud {selectedPlan}
            </div>
            <div className="text-[11px] font-mono text-emerald-400">
              SLA 99.98% 正常
            </div>
          </div>
        </aside>

        {/* Page Body */}
        <main className="flex-1 p-6 lg:p-8 max-w-5xl">
          {/* 1. /dashboard — Executive Dashboard with isolated top-right live telemetry pill */}
          {page === "dashboard" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">经营总览</h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    实时追踪订阅营收、支付健康度与全球边缘节点状态。
                  </p>
                </div>

                {/* Isolated Dynamic Telemetry Pill — ideal for UIGuard Ignore Region */}
                <div
                  data-dynamic-region="live-telemetry"
                  className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl border border-zinc-800 bg-zinc-900/90 text-xs font-mono text-zinc-300"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>同步于 {telemetry.syncedAt}</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-emerald-300">{telemetry.nodes} 节点在线</span>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">月经常性收入 (MRR)</div>
                  <div className="text-2xl font-mono font-semibold mt-2">$128,450</div>
                  <div className="text-xs text-emerald-400 font-mono mt-1">+14.2% MoM</div>
                </div>
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">活跃付费团队</div>
                  <div className="text-2xl font-mono font-semibold mt-2">1,842</div>
                  <div className="text-xs text-emerald-400 font-mono mt-1">+96 本月新增</div>
                </div>
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">支付成功率</div>
                  <div className="text-2xl font-mono font-semibold mt-2 text-emerald-400">
                    99.64%
                  </div>
                  <div className="text-xs text-zinc-500 font-mono mt-1">近 30 天均值</div>
                </div>
                <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-900/60">
                  <div className="text-xs text-zinc-400">网关 P95 延迟</div>
                  <div className="text-2xl font-mono font-semibold mt-2">42ms</div>
                  <div className="text-xs text-zinc-500 font-mono mt-1">目标 &lt; 80ms</div>
                </div>
              </div>

              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">近 7 个月 MRR 增长趋势 (千美元)</h2>
                  <span className="text-xs font-mono text-zinc-400">2026 H2</span>
                </div>
                <div className="grid grid-cols-7 gap-3 items-end h-44 pt-4">
                  {MONTHLY_REVENUE.map((item) => (
                    <div key={item.month} className="flex flex-col items-center gap-2 h-full justify-end">
                      <span className="text-[11px] font-mono text-zinc-400">${item.value}k</span>
                      <div
                        className="w-full rounded-t-lg bg-indigo-500/80 border border-indigo-400/40"
                        style={{ height: `${Math.round((item.value / 135) * 100)}%` }}
                      />
                      <span className="text-xs font-mono text-zinc-500">{item.month}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 2. /orders — Orders Center with deterministic filter-race bug in v2-pr-candidate */}
          {page === "orders" && (
            <div
              className="space-y-5"
              data-orders-filter={orderFilter}
              data-orders-count={visibleOrders.length}
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">支付流水与订单中心</h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    共 <span className="font-mono text-zinc-200">{visibleOrders.length}</span> 笔订单 · 当前筛选：
                    <span className="font-mono text-indigo-300">{orderFilter}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {(
                    [
                      ["all", "全部订单"],
                      ["paid", "已支付"],
                      ["failed", "支付失败"],
                      ["refunded", "已退款"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      data-filter={value}
                      onClick={() => handleOrderFilterChange(value)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        orderFilter === value
                          ? "bg-indigo-500 border-indigo-400 text-white"
                          : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
                <div className="grid grid-cols-12 px-4 py-2.5 border-b border-zinc-800 text-xs font-medium text-zinc-400 bg-zinc-900/80">
                  <div className="col-span-2">订单编号</div>
                  <div className="col-span-3">客户团队</div>
                  <div className="col-span-2">订阅方案</div>
                  <div className="col-span-2">金额</div>
                  <div className="col-span-1">状态</div>
                  <div className="col-span-2 text-right">创建时间</div>
                </div>
                <div className="divide-y divide-zinc-800/80">
                  {visibleOrders.map((order, idx) => {
                    const meta = STATUS_META[order.status];
                    return (
                      <div
                        key={`${order.id}-${idx}`}
                        data-order-status={order.status}
                        className="grid grid-cols-12 px-4 py-3 text-sm items-center"
                      >
                        <div className="col-span-2 font-mono text-xs text-zinc-400">
                          {order.id}
                        </div>
                        <div className="col-span-3 font-medium text-zinc-100">
                          {order.customer}
                        </div>
                        <div className="col-span-2 text-xs text-zinc-300">{order.plan}</div>
                        <div className="col-span-2 font-mono text-xs text-zinc-200">
                          {order.amount}
                        </div>
                        <div className="col-span-1">
                          <span
                            className={`inline-block text-[11px] font-medium px-2 py-0.5 rounded border whitespace-nowrap ${meta.cls}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <div className="col-span-2 text-right font-mono text-xs text-zinc-500">
                          {order.createdAt}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 3. /billing — Intentional Pricing Redesign in v2-pr-candidate & v3-pr-fixed */}
          {page === "billing" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">订阅与定价方案</h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    按团队规模灵活切换套餐，随时升级或降级。
                  </p>
                </div>

                <div className="inline-flex items-center p-1 rounded-lg border border-zinc-800 bg-zinc-900 text-xs">
                  <button
                    type="button"
                    onClick={() => setBillingCycle("monthly")}
                    className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                      billingCycle === "monthly"
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400"
                    }`}
                  >
                    按月付费
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingCycle("annual")}
                    className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                      billingCycle === "annual"
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400"
                    }`}
                  >
                    按年付费
                  </button>
                </div>
              </div>

              {isBillingRedesigned && (
                <div className="px-4 py-3 rounded-xl border border-indigo-500/40 bg-indigo-500/12 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm">
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500 text-white">
                      年付立省 20%
                    </span>
                    <span className="text-indigo-100 font-medium">
                      升级 Pro 年付方案立减 $238/年，并赠送 2 个免费并发测试节点
                    </span>
                  </div>
                  <span className="text-xs font-mono text-indigo-300 shrink-0">
                    限时优惠
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    name: "Starter",
                    price: billingCycle === "annual" ? "$23" : "$29",
                    desc: "适合个人开发者与小型验证项目",
                    features: ["最多 3 名成员", "每月 200 次自动回归", "7 天历史基线保留"],
                  },
                  {
                    name: "Pro",
                    price: billingCycle === "annual" ? "$79" : "$99",
                    desc: "适合高速迭代的前端与全栈团队",
                    features: ["最多 20 名成员", "无限次本地验证与实时直播", "90 天基线与忽略区记忆库"],
                    recommended: true,
                  },
                  {
                    name: "Enterprise",
                    price: billingCycle === "annual" ? "$239" : "$299",
                    desc: "适合中大型研发组织的私有化治理",
                    features: ["无限成员与 SSO 单点登录", "专属审计日志与 SLA 保障", "企业内网 MCP 集群接入"],
                  },
                ].map((tier) => {
                  const highlight = isBillingRedesigned && tier.recommended;
                  return (
                    <div
                      key={tier.name}
                      className={`p-5 rounded-xl border flex flex-col justify-between space-y-5 ${
                        highlight
                          ? "border-indigo-500 bg-indigo-950/30 shadow-lg shadow-indigo-500/10"
                          : "border-zinc-800 bg-zinc-900/50"
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-base font-semibold">{tier.name}</span>
                          {highlight && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/20 border border-indigo-400/50 text-indigo-200">
                              最受欢迎 · 推荐
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline gap-1">
                          <span className="text-3xl font-mono font-bold">{tier.price}</span>
                          <span className="text-xs text-zinc-400">/ 月</span>
                        </div>
                        <p className="text-xs text-zinc-400">{tier.desc}</p>
                        <ul className="space-y-2 pt-2 border-t border-zinc-800/80 text-xs text-zinc-300">
                          {tier.features.map((f) => (
                            <li key={f} className="flex items-center gap-2">
                              <span className="text-emerald-400">✓</span>
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedPlan(tier.name)}
                        className={`w-full py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                          highlight
                            ? "bg-indigo-500 hover:bg-indigo-400 text-white shadow-sm"
                            : "border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
                        }`}
                      >
                        {highlight
                          ? "升级至 Pro 推荐方案"
                          : selectedPlan === tier.name
                            ? "当前使用中"
                            : `选择 ${tier.name}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. /team — Completely untouched control route (0.00% diff -> 0 Token pass) */}
          {page === "team" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">团队与权限管理</h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    管理工作区成员角色与双因素认证（2FA）安全策略。
                  </p>
                </div>
                <div className="px-3 py-1.5 rounded-lg border border-zinc-800 bg-zinc-900 text-xs font-mono text-zinc-300">
                  已用席位 5 / 20
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 divide-y divide-zinc-800/80">
                {TEAM_MEMBERS.map((m) => (
                  <div
                    key={m.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-200">
                        {m.name.slice(0, 1)}
                      </div>
                      <div>
                        <div className="text-sm font-medium text-zinc-100">{m.name}</div>
                        <div className="text-xs font-mono text-zinc-400">{m.email}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                          m.mfaEnabled
                            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                            : "border-zinc-700 bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {m.mfaEnabled ? "2FA 已开启" : "未开启 2FA"}
                      </span>
                      <span className="text-xs font-mono px-2.5 py-1 rounded-md border border-zinc-700 bg-zinc-800/80 text-zinc-200 min-w-[76px] text-center">
                        {m.role}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. /settings — Unintended CSS layout regression in v2-pr-candidate */}
          {page === "settings" && (
            <div
              className={`space-y-5 max-w-2xl ${
                isSettingsRegressed ? "nova-settings-regression" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">系统与安全设置</h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    配置工作区基本信息、Webhook 回调与异常告警策略。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSavedNotice(true)}
                  className="nova-save-btn px-4 py-2 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 text-white transition cursor-pointer shrink-0"
                >
                  保存配置
                </button>
              </div>

              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60 space-y-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">工作区名称</span>
                  <input
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-950 text-sm text-zinc-100"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">
                    生产 Webhook 回调地址
                  </span>
                  <input
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-950 text-sm font-mono text-zinc-100"
                  />
                </label>

                <label className="flex items-center justify-between pt-2 border-t border-zinc-800/80 cursor-pointer">
                  <div>
                    <div className="text-sm font-medium text-zinc-200">
                      支付失败即时告警
                    </div>
                    <div className="text-xs text-zinc-400">
                      当连续出现支付失败订单时自动推送告警至 Slack 与值班邮箱
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={alertOnFailure}
                    onChange={(e) => setAlertOnFailure(e.target.checked)}
                    className="w-4 h-4 accent-indigo-500"
                  />
                </label>

                {savedNotice && (
                  <div className="text-xs text-emerald-400 font-medium">
                    ✓ 工作区配置已保存
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
