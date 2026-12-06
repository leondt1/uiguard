import { useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  PlusSquare,
  X,
} from "lucide-react";
import {
  ReactCompareSlider,
  ReactCompareSliderImage,
} from "react-compare-slider";
import type { HitlStatus, ProofBundle, VisualDiffItem } from "@uiguard/core/types";
import { isActiveRegression, resolveAssetSrc } from "../lib/types";

type DiffMode = "curtain" | "overlay" | "side";

interface IntentDiffViewerProps {
  bundle: ProofBundle;
  isOfflineReport: boolean;
  onHitlDecision: (
    route: string,
    decision: Exclude<HitlStatus, "pending">
  ) => Promise<void>;
  onAddIgnoreRegion: (params: {
    route: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    label: string;
  }) => Promise<void>;
  onCopyRoutePrompt: (item: VisualDiffItem) => void;
}

function getVerdictBadge(item: VisualDiffItem): { text: string; className: string } {
  const pct = Math.round(item.confidence * 100);
  switch (item.verdict) {
    case "BREAKING_REGRESSION":
      return {
        text: `意外样式回归 · 置信度 ${pct}%`,
        className: "tint-error",
      };
    case "EXPECTED_CHANGE":
      return {
        text: `预期改版 · 置信度 ${pct}%`,
        className: "tint-primary",
      };
    case "NEEDS_REVIEW":
      return {
        text: `待人工复核 · 置信度 ${pct}%`,
        className: "tint-warning",
      };
    case "BASELINE_INITIALIZED":
      return {
        text: "首次基线已建立",
        className: "tint-muted",
      };
    default:
      return {
        text: "零差异自动放行",
        className: "tint-success",
      };
  }
}

function getHitlBadge(status: HitlStatus): { text: string; className: string } | null {
  switch (status) {
    case "approved_baseline":
      return { text: "已写入新基线 (SQLite)", className: "tint-success" };
    case "confirmed_bug":
      return { text: "已标记为回归 Bug", className: "tint-error" };
    case "ignored_noise":
      return { text: "已记入误报忽略记忆", className: "tint-muted" };
    default:
      return null;
  }
}

export function IntentDiffViewer({
  bundle,
  isOfflineReport,
  onHitlDecision,
  onAddIgnoreRegion,
  onCopyRoutePrompt,
}: IntentDiffViewerProps) {
  const viewportW = bundle.viewport?.width ?? 1280;
  const viewportH = bundle.viewport?.height ?? 800;

  const unexpectedList = useMemo(
    () =>
      bundle.visualDiffs.filter(
        (d) =>
          d.verdict === "BREAKING_REGRESSION" ||
          d.verdict === "NEEDS_REVIEW" ||
          (d.zone === "regression_guard" &&
            d.verdict !== "UNCHANGED" &&
            d.verdict !== "BASELINE_INITIALIZED")
      ),
    [bundle.visualDiffs]
  );

  const expectedList = useMemo(
    () =>
      bundle.visualDiffs.filter(
        (d) =>
          !unexpectedList.includes(d) &&
          (d.verdict === "EXPECTED_CHANGE" || d.verdict === "BASELINE_INITIALIZED")
      ),
    [bundle.visualDiffs, unexpectedList]
  );

  const unchangedList = useMemo(
    () => bundle.visualDiffs.filter((d) => d.verdict === "UNCHANGED"),
    [bundle.visualDiffs]
  );

  const defaultSelected =
    unexpectedList[0]?.route ??
    expectedList[0]?.route ??
    unchangedList[0]?.route ??
    "";

  const [selectedRoute, setSelectedRoute] = useState<string>(defaultSelected);
  const [diffMode, setDiffMode] = useState<DiffMode>("curtain");
  const [showDiffBoxes, setShowDiffBoxes] = useState<boolean>(true);
  const [showIgnore, setShowIgnore] = useState<boolean>(false);
  const [showUnchanged, setShowUnchanged] = useState<boolean>(false);
  const [drawingIgnore, setDrawingIgnore] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [draftBox, setDraftBox] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [ignoreLabel, setIgnoreLabel] = useState("动态区域");
  const stageRef = useRef<HTMLDivElement>(null);

  const activeItem =
    bundle.visualDiffs.find((d) => d.route === selectedRoute) ??
    bundle.visualDiffs[0];

  if (!activeItem) {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted-foreground)]">
        当前运行暂无视觉截图数据。
      </div>
    );
  }

  const baseSrc = resolveAssetSrc(activeItem.baselineAsset);
  const currSrc = resolveAssetSrc(activeItem.currentAsset);
  const diffOverlaySrc = resolveAssetSrc(activeItem.diffOverlayAsset);
  const ignoreCount = activeItem.ignoreRegionsApplied?.length ?? 0;
  const activeRegressionCount = unexpectedList.filter(isActiveRegression).length;
  const verdictPill = getVerdictBadge(activeItem);
  const hitlPill = getHitlBadge(activeItem.hitlStatus);

  const clientToViewportCoords = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    const x = Math.max(
      0,
      Math.min(viewportW, Math.round(((clientX - rect.left) / rect.width) * viewportW))
    );
    const y = Math.max(
      0,
      Math.min(viewportH, Math.round(((clientY - rect.top) / rect.height) * viewportH))
    );
    return { x, y };
  };

  const renderRouteItem = (r: VisualDiffItem) => {
    const active = r.route === activeItem.route;
    let dotClass = "bg-[var(--primary)]";
    let statusText = `${r.diffPercentage.toFixed(2)}%`;

    if (r.hitlStatus === "approved_baseline") {
      dotClass = "bg-[var(--success)]";
      statusText = "已批准基线";
    } else if (r.hitlStatus === "ignored_noise") {
      dotClass = "bg-[var(--muted-foreground)]";
      statusText = "已忽略";
    } else if (r.verdict === "BREAKING_REGRESSION") {
      dotClass = "bg-[var(--error)]";
    } else if (r.verdict === "NEEDS_REVIEW") {
      dotClass = "bg-[var(--warning)]";
    } else if (r.verdict === "BASELINE_INITIALIZED") {
      dotClass = "bg-[var(--muted-foreground)]";
      statusText = "初始基线";
    } else if (r.verdict === "UNCHANGED") {
      dotClass = "bg-[var(--success)]";
      statusText = "0.00%";
    }

    return (
      <button
        key={r.route}
        type="button"
        onClick={() => {
          setSelectedRoute(r.route);
          setDraftBox(null);
          setDrawingIgnore(false);
        }}
        className={`w-full text-left px-2.5 py-2 rounded-lg border transition cursor-pointer ${
          active
            ? "border-[var(--primary)] bg-[var(--secondary)]"
            : "border-transparent surface-hover"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
            <span className="text-xs font-mono font-medium truncate">
              {r.route}
            </span>
          </div>
          <span className="text-xs font-mono text-[var(--muted-foreground)] shrink-0">
            {statusText}
          </span>
        </div>
      </button>
    );
  };

  const getOutsideLabelClass = (box: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): string => {
    const alignRight = box.x > viewportW * 0.65;
    const hAlign = alignRight ? "right-0" : "left-0";

    // Prefer placing above the box so the diff area itself is never obstructed
    if (box.y >= 34) {
      return `bottom-full mb-1.5 ${hAlign}`;
    }
    // Near the top edge: place cleanly below the box
    if (box.y + box.height <= viewportH - 34) {
      return `top-full mt-1.5 ${hAlign}`;
    }
    // Tall box spanning top-to-bottom: place to the right or left outside the box
    if (box.x + box.width <= viewportW - 190) {
      return "left-full ml-1.5 top-1";
    }
    if (box.x >= 190) {
      return "right-full mr-1.5 top-1";
    }
    // Full-viewport box fallback: compact corner badge
    return "top-2 right-2 opacity-90";
  };

  const renderBoxOverlays = () => (
    <div className="absolute inset-0 pointer-events-none z-10">
      {showDiffBoxes &&
        activeItem.boundingBoxes.map((box, idx) => {
          const leftPct = (box.x / viewportW) * 100;
          const topPct = (box.y / viewportH) * 100;
          const widthPct = (box.width / viewportW) * 100;
          const heightPct = (box.height / viewportH) * 100;
          const isRegression =
            activeItem.verdict === "BREAKING_REGRESSION" ||
            activeItem.verdict === "NEEDS_REVIEW";
          const labelPosClass = getOutsideLabelClass(box);
          return (
            <div
              key={idx}
              className={`absolute rounded-md ${
                isRegression ? "diff-box" : "expected-box"
              }`}
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
                width: `${widthPct}%`,
                height: `${heightPct}%`,
              }}
            >
              {idx === 0 && (
                <span
                  data-testid="diff-box-label"
                  className={`absolute ${labelPosClass} px-2 py-0.5 rounded text-[11px] leading-tight font-medium border shadow-sm whitespace-nowrap ${
                    isRegression
                      ? "border-[var(--error)] bg-[var(--card)]/95 text-[var(--error)]"
                      : "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
                  }`}
                >
                  {isRegression ? "差异回归区域" : "预期改版区域"} (
                  {Math.round(box.width)}×{Math.round(box.height)})
                </span>
              )}
            </div>
          );
        })}

      {showIgnore &&
        activeItem.ignoreRegionsApplied?.map((reg, idx) => {
          const regPosClass = getOutsideLabelClass({
            x: reg.x1,
            y: reg.y1,
            width: Math.max(0, reg.x2 - reg.x1),
            height: Math.max(0, reg.y2 - reg.y1),
          });
          return (
            <div
              key={reg.id ?? idx}
              className="ignore-box absolute rounded-md"
              style={{
                left: `${(reg.x1 / viewportW) * 100}%`,
                top: `${(reg.y1 / viewportH) * 100}%`,
                width: `${((reg.x2 - reg.x1) / viewportW) * 100}%`,
                height: `${((reg.y2 - reg.y1) / viewportH) * 100}%`,
              }}
            >
              <span
                className={`absolute ${regPosClass} px-1.5 py-0.5 rounded text-[11px] leading-tight font-mono border border-[var(--warning)] bg-[var(--card)]/95 text-[var(--warning)] whitespace-nowrap`}
              >
                忽略区: {reg.label}
              </span>
            </div>
          );
        })}

      {draftBox && (
        <div
          className="ignore-box absolute rounded-md"
          style={{
            left: `${(draftBox.x1 / viewportW) * 100}%`,
            top: `${(draftBox.y1 / viewportH) * 100}%`,
            width: `${((draftBox.x2 - draftBox.x1) / viewportW) * 100}%`,
            height: `${((draftBox.y2 - draftBox.y1) / viewportH) * 100}%`,
          }}
        />
      )}
    </div>
  );

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left Partitioned Route List */}
      <aside className="lg:col-span-4 xl:col-span-3 rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        {/* Group 1: Unexpected Regressions */}
        <div className="p-3 border-b border-[var(--card-border)]">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--error)]">
              意外回归区 (防回归保护)
            </span>
            <span className="text-xs font-mono tabular-nums text-[var(--error)]">
              {activeRegressionCount}
            </span>
          </div>
          <div className="space-y-1">
            {unexpectedList.length > 0 ? (
              unexpectedList.map(renderRouteItem)
            ) : (
              <div className="px-2.5 py-2 text-xs text-[var(--success)]">
                ✓ 当前无未处理的意外回归
              </div>
            )}
          </div>
        </div>

        {/* Group 2: Expected Changes */}
        <div className="p-3 border-b border-[var(--card-border)]">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              预期改动区 / 初始基线
            </span>
            <span className="text-xs font-mono tabular-nums text-[var(--muted-foreground)]">
              {expectedList.length}
            </span>
          </div>
          <div className="space-y-1">
            {expectedList.length > 0 ? (
              expectedList.map(renderRouteItem)
            ) : (
              <div className="px-2.5 py-1.5 text-xs text-[var(--muted-foreground)]">
                无预期改动路由
              </div>
            )}
          </div>
        </div>

        {/* Group 3: Unchanged Zero-Token */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => setShowUnchanged((v) => !v)}
            className="w-full flex items-center justify-between px-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          >
            <span className="font-medium">零差异自动放行 (0 Token)</span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              {unchangedList.length} 路由
              {showUnchanged ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
          </button>
          {showUnchanged && (
            <div className="mt-2 space-y-1">
              {unchangedList.length > 0 ? (
                unchangedList.map(renderRouteItem)
              ) : (
                <div className="px-2.5 py-1.5 text-xs text-[var(--muted-foreground)]">
                  无零差异路由
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Visual Inspection Canvas & AI Diagnosis */}
      <div className="lg:col-span-8 xl:col-span-9 space-y-4 min-w-0">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
          {/* Canvas Toolbar */}
          <div className="px-4 py-3 border-b border-[var(--card-border)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <code className="text-sm font-semibold font-mono">
                {activeItem.route}
              </code>
              <span
                className={`text-xs px-2 py-0.5 rounded-md border ${
                  activeItem.zone === "regression_guard"
                    ? "tint-error"
                    : "tint-primary"
                }`}
              >
                {activeItem.zone === "regression_guard"
                  ? "非迭代防回归区"
                  : "预期改动区"}
              </span>
              <span className="text-xs font-mono tabular-nums text-[var(--muted-foreground)]">
                差异 {activeItem.diffPercentage.toFixed(2)}%
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5 bg-[var(--background)] text-xs">
                <button
                  type="button"
                  onClick={() => setDiffMode("curtain")}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                    diffMode === "curtain"
                      ? "bg-[var(--secondary)] text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)]"
                  }`}
                >
                  卷帘对比
                </button>
                <button
                  type="button"
                  onClick={() => setDiffMode("overlay")}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                    diffMode === "overlay"
                      ? "bg-[var(--secondary)] text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)]"
                  }`}
                >
                  红框高亮
                </button>
                <button
                  type="button"
                  onClick={() => setDiffMode("side")}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                    diffMode === "side"
                      ? "bg-[var(--secondary)] text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)]"
                  }`}
                >
                  并排
                </button>
              </div>

              {activeItem.boundingBoxes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDiffBoxes((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                    showDiffBoxes
                      ? "tint-error"
                      : "border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                  }`}
                >
                  {showDiffBoxes ? <Eye size={13} /> : <EyeOff size={13} />}
                  <span>差异框 ({activeItem.boundingBoxes.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowIgnore((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                  showIgnore
                    ? "tint-warning"
                    : "border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                }`}
              >
                {showIgnore ? <Eye size={13} /> : <EyeOff size={13} />}
                <span>动态忽略区 ({ignoreCount})</span>
              </button>

              {!isOfflineReport && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawingIgnore((v) => !v);
                    setShowIgnore(true);
                    setDraftBox(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                    drawingIgnore
                      ? "tint-primary"
                      : "border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] surface-hover"
                  }`}
                >
                  <PlusSquare size={13} />
                  <span>{drawingIgnore ? "取消框选" : "框选忽略区"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Interactive Ignore-Box Confirmation Strip */}
          {drawingIgnore && (
            <div className="px-4 py-2.5 border-b border-[var(--card-border)] surface-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--muted-foreground)]">
                {draftBox
                  ? `已框选 (${draftBox.x1}, ${draftBox.y1}) → (${draftBox.x2}, ${draftBox.y2})`
                  : "请在下方截图上按住鼠标左键拖拽框选要忽略的动态区域"}
              </span>
              {draftBox && (
                <div className="flex items-center gap-2">
                  <input
                    value={ignoreLabel}
                    onChange={(e) => setIgnoreLabel(e.target.value)}
                    placeholder="忽略区名称"
                    className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await onAddIgnoreRegion({
                        route: activeItem.route,
                        ...draftBox,
                        label: ignoreLabel || "动态区域",
                      });
                      setDraftBox(null);
                      setDrawingIgnore(false);
                    }}
                    className="px-2.5 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                  >
                    保存忽略区
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Interactive Comparison Stage */}
          <div className="p-4 sm:p-5 checkerboard">
            {diffMode === "side" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--muted-foreground)]">
                    已批准基线 (Baseline)
                  </div>
                  <div className="relative rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--background)]">
                    {baseSrc ? (
                      <img
                        src={baseSrc}
                        alt="Baseline"
                        className="w-full h-auto block"
                      />
                    ) : (
                      <div className="h-56 flex items-center justify-center text-xs text-[var(--muted-foreground)]">
                        无历史基线（首次初始化）
                      </div>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--muted-foreground)]">
                    当前分支 (HEAD)
                  </div>
                  <div className="relative rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--background)]">
                    {currSrc && (
                      <img
                        src={currSrc}
                        alt="Current"
                        className="w-full h-auto block"
                      />
                    )}
                    {renderBoxOverlays()}
                  </div>
                </div>
              </div>
            ) : (
              <div
                ref={stageRef}
                onPointerDown={(e) => {
                  if (!drawingIgnore) return;
                  const pt = clientToViewportCoords(e.clientX, e.clientY);
                  setDragStart(pt);
                  setDraftBox({ x1: pt.x, y1: pt.y, x2: pt.x + 1, y2: pt.y + 1 });
                }}
                onPointerMove={(e) => {
                  if (!drawingIgnore || !dragStart) return;
                  const pt = clientToViewportCoords(e.clientX, e.clientY);
                  setDraftBox({
                    x1: Math.min(dragStart.x, pt.x),
                    y1: Math.min(dragStart.y, pt.y),
                    x2: Math.max(dragStart.x, pt.x),
                    y2: Math.max(dragStart.y, pt.y),
                  });
                }}
                onPointerUp={() => {
                  setDragStart(null);
                }}
                className={`relative w-full rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--background)] shadow-sm ${
                  drawingIgnore ? "cursor-crosshair" : ""
                }`}
              >
                {diffMode === "curtain" && baseSrc && currSrc && !drawingIgnore ? (
                  <div className="relative">
                    <ReactCompareSlider
                      position={54}
                      itemOne={
                        <ReactCompareSliderImage
                          src={baseSrc}
                          alt="Approved Baseline"
                        />
                      }
                      itemTwo={
                        <ReactCompareSliderImage
                          src={currSrc}
                          alt="Current HEAD"
                        />
                      }
                      style={{ width: "100%", height: "auto" }}
                    />
                    {renderBoxOverlays()}
                    <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md text-xs font-medium border border-[var(--border)] bg-[var(--card)]/90 backdrop-blur pointer-events-none z-20">
                      已批准基线 (Baseline)
                    </div>
                    <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded-md text-xs font-medium border border-[var(--border)] bg-[var(--card)]/90 backdrop-blur pointer-events-none z-20">
                      当前分支 (HEAD)
                    </div>
                  </div>
                ) : (
                  <div className="relative">
                    <img
                      src={
                        diffMode === "overlay" && diffOverlaySrc
                          ? diffOverlaySrc
                          : currSrc ?? baseSrc
                      }
                      alt={`${activeItem.route} diff`}
                      className="w-full h-auto block select-none"
                      draggable={false}
                    />
                    {renderBoxOverlays()}
                  </div>
                )}
              </div>
            )}

            <div className="mt-2.5 flex items-center justify-between text-xs text-[var(--muted-foreground)]">
              <span>
                {diffMode === "curtain"
                  ? "拖动中间滑块对比基线与当前版本"
                  : diffMode === "overlay"
                    ? "高亮显示 odiff 定位出的差异边界框与像素热区"
                    : "左右并排查看基线与当前版本"}
              </span>
              <span className="font-mono tabular-nums">
                odiff 耗时 {activeItem.diffDurationMs ?? 0}ms · 差异框{" "}
                {activeItem.boundingBoxes.length} 个
              </span>
            </div>
          </div>

          {/* AI Inspection Verdict & HITL Decision Bar */}
          <div className="p-4 sm:p-5 border-t border-[var(--card-border)] space-y-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  AI 看图甄别结论
                </span>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full border font-medium ${verdictPill.className}`}
                >
                  {verdictPill.text}
                </span>
                {hitlPill && (
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full border font-medium ${hitlPill.className}`}
                  >
                    {hitlPill.text}
                  </span>
                )}
              </div>
              <p className="text-sm text-[var(--foreground)] leading-relaxed">
                {activeItem.aiSummary}
              </p>
              {activeItem.suspectedCause && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-[var(--muted-foreground)]">
                  <span>疑似根因：</span>
                  <code className="font-mono px-2 py-0.5 rounded bg-[var(--secondary)] text-[var(--foreground)]">
                    {activeItem.suspectedCause}
                  </code>
                </div>
              )}
              {activeItem.suggestedFix && (
                <div className="text-xs text-[var(--muted-foreground)] pt-0.5">
                  修复建议：{activeItem.suggestedFix}
                </div>
              )}
            </div>

            {/* HITL Action Row */}
            <div className="pt-3 border-t border-[var(--card-border)] flex flex-wrap items-center justify-between gap-2.5">
              {isOfflineReport ? (
                <span className="text-xs text-[var(--muted-foreground)]">
                  离线单文件报告为只读模式；在本地启动 `uiguard serve` 可执行基线批准与忽略区保存。
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onHitlDecision(activeItem.route, "confirmed_bug")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border tint-error hover:opacity-85 transition cursor-pointer"
                  >
                    <X size={13} />
                    <span>确认为回归 Bug</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onHitlDecision(activeItem.route, "approved_baseline")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border tint-success hover:opacity-85 transition cursor-pointer"
                  >
                    <Check size={13} />
                    <span>批准为新基线</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onHitlDecision(activeItem.route, "ignored_noise")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition cursor-pointer"
                  >
                    <span>记为动态噪音 (防复报)</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onCopyRoutePrompt(activeItem)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] bg-[var(--secondary)] text-[var(--foreground)] hover:opacity-90 transition cursor-pointer"
              >
                <Copy size={13} />
                <span>复制该路由修复提示给 Agent</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
