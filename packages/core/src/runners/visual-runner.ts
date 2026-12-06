import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { compare } from "odiff-bin";
import { chromium, type Browser, type BrowserContext } from "playwright";
import sharp from "sharp";
import {
  getViewportKey,
  resolveRouteUrl,
  sanitizeRouteKey,
  type ResolvedUIGuardConfig,
} from "../schema/config.js";
import type { BoundingBox, IgnoreRegionBox } from "../schema/proof-bundle.js";
import type { UIGuardRepository } from "../storage/repository.js";

export interface VisualCaptureItem {
  route: string;
  zone: "expected" | "regression_guard";
  status: "UNCHANGED" | "BASELINE_INITIALIZED" | "HAS_DIFF";
  diffPercentage: number;
  diffDurationMs: number;
  baselineAsset?: string;
  currentAsset: string;
  diffOverlayAsset?: string;
  cropAsset?: string;
  boundingBoxes: BoundingBox[];
  ignoreRegionsApplied: IgnoreRegionBox[];
  consoleErrors: string[];
  networkErrors: string[];
}

export interface VisualLiveFrame {
  route: string;
  url: string;
  action: string;
  imageAsset: string;
}

export interface VisualRunnerOptions {
  projectRoot: string;
  projectId?: string;
  stateDir: string;
  runDir: string;
  runId: string;
  config: ResolvedUIGuardConfig;
  routes: string[];
  routeZoneMap: Record<string, "expected" | "regression_guard">;
  repository: UIGuardRepository;
  extraQuery?: Record<string, string>;
  concurrency?: number;
  headed?: boolean;
  onRouteStart?: (route: string, zone: "expected" | "regression_guard") => void;
  onRouteComplete?: (item: VisualCaptureItem) => void;
  onLiveFrame?: (frame: VisualLiveFrame) => void;
}

const DISABLE_ANIMATIONS_CSS = `
*, *::before, *::after {
  animation-delay: 0s !important;
  animation-duration: 0s !important;
  transition-delay: 0s !important;
  transition-duration: 0s !important;
  caret-color: transparent !important;
}
`;

export function clusterLinesToBoxes(
  diffLines: number[] | undefined,
  diffCols: number[] | undefined,
  imgWidth: number,
  imgHeight: number,
  padding = 24
): BoundingBox[] {
  if (!diffLines || diffLines.length === 0) {
    return [{ x: 0, y: 0, width: imgWidth, height: imgHeight }];
  }

  const sortedLines = [...diffLines].sort((a, b) => a - b);
  const sortedCols =
    diffCols && diffCols.length > 0 ? [...diffCols].sort((a, b) => a - b) : undefined;

  const colMin = sortedCols ? Math.max(0, sortedCols[0]! - padding) : 0;
  const colMax = sortedCols
    ? Math.min(imgWidth, sortedCols[sortedCols.length - 1]! + padding)
    : imgWidth;
  const boxWidth = Math.max(16, colMax - colMin);

  const clusters: Array<{ start: number; end: number }> = [];
  let currentStart = sortedLines[0]!;
  let currentEnd = sortedLines[0]!;

  for (let i = 1; i < sortedLines.length; i++) {
    const line = sortedLines[i]!;
    if (line - currentEnd <= 28) {
      currentEnd = line;
    } else {
      clusters.push({ start: currentStart, end: currentEnd });
      currentStart = line;
      currentEnd = line;
    }
  }
  clusters.push({ start: currentStart, end: currentEnd });

  return clusters.slice(0, 8).map((c) => {
    const y = Math.max(0, c.start - padding);
    const y2 = Math.min(imgHeight, c.end + padding);
    return {
      x: colMin,
      y,
      width: boxWidth,
      height: Math.max(16, y2 - y),
    };
  });
}

function mergeBoundingBoxes(boxes: BoundingBox[], maxW: number, maxH: number): BoundingBox {
  if (boxes.length === 0) {
    return { x: 0, y: 0, width: maxW, height: maxH };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = 0;
  let maxY = 0;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  const x = Math.max(0, Math.floor(minX));
  const y = Math.max(0, Math.floor(minY));
  const width = Math.max(32, Math.min(maxW - x, Math.ceil(maxX - x)));
  const height = Math.max(32, Math.min(maxH - y, Math.ceil(maxY - y)));
  return { x, y, width, height };
}

async function createTriptychCrop(params: {
  baselinePath: string;
  currentPath: string;
  diffPath: string;
  outCropPath: string;
  boxes: BoundingBox[];
  viewport: { width: number; height: number };
}): Promise<void> {
  const baseMeta = await sharp(params.baselinePath).metadata();
  const imgW = baseMeta.width ?? params.viewport.width;
  const imgH = baseMeta.height ?? params.viewport.height;
  const region = mergeBoundingBoxes(params.boxes, imgW, imgH);

  // Ensure extract fits within each image safely
  const currMeta = await sharp(params.currentPath).metadata();
  const diffMeta = await sharp(params.diffPath).metadata();
  const safeW = Math.min(
    region.width,
    (baseMeta.width ?? imgW) - region.x,
    (currMeta.width ?? imgW) - region.x,
    (diffMeta.width ?? imgW) - region.x
  );
  const safeH = Math.min(
    region.height,
    (baseMeta.height ?? imgH) - region.y,
    (currMeta.height ?? imgH) - region.y,
    (diffMeta.height ?? imgH) - region.y
  );

  const extractBox =
    safeW >= 16 && safeH >= 16
      ? { left: region.x, top: region.y, width: safeW, height: safeH }
      : { left: 0, top: 0, width: Math.min(imgW, currMeta.width ?? imgW), height: Math.min(imgH, currMeta.height ?? imgH) };

  const panelTargetW = Math.min(340, Math.max(160, extractBox.width));
  const scale = panelTargetW / extractBox.width;
  const panelTargetH = Math.max(32, Math.round(extractBox.height * scale));
  const gap = 8;

  const [baseBuf, currBuf, diffBuf] = await Promise.all([
    sharp(params.baselinePath)
      .extract(extractBox)
      .resize(panelTargetW, panelTargetH, { fit: "fill" })
      .png()
      .toBuffer(),
    sharp(params.currentPath)
      .extract(extractBox)
      .resize(panelTargetW, panelTargetH, { fit: "fill" })
      .png()
      .toBuffer(),
    sharp(params.diffPath)
      .extract(extractBox)
      .resize(panelTargetW, panelTargetH, { fit: "fill" })
      .png()
      .toBuffer(),
  ]);

  const totalW = panelTargetW * 3 + gap * 2;
  await sharp({
    create: {
      width: totalW,
      height: panelTargetH,
      channels: 4,
      background: { r: 24, g: 24, b: 27, alpha: 1 },
    },
  })
    .composite([
      { input: baseBuf, left: 0, top: 0 },
      { input: currBuf, left: panelTargetW + gap, top: 0 },
      { input: diffBuf, left: (panelTargetW + gap) * 2, top: 0 },
    ])
    .png({ compressionLevel: 9 })
    .toFile(params.outCropPath);
}

function parseCookiesForUrl(
  cookies: string[],
  targetUrl: string
): Array<{ name: string; value: string; url: string }> {
  const origin = new URL(targetUrl).origin;
  const parsed: Array<{ name: string; value: string; url: string }> = [];
  for (const raw of cookies) {
    const firstPart = raw.split(";")[0]?.trim();
    if (!firstPart) continue;
    const eq = firstPart.indexOf("=");
    if (eq <= 0) continue;
    parsed.push({
      name: firstPart.slice(0, eq).trim(),
      value: firstPart.slice(eq + 1).trim(),
      url: origin,
    });
  }
  return parsed;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      if (current !== undefined) {
        await worker(current);
      }
    }
  });
  await Promise.all(runners);
}

export async function runVisualVerification(
  opts: VisualRunnerOptions
): Promise<VisualCaptureItem[]> {
  const viewport = opts.config.viewport;
  const viewportKey = getViewportKey(viewport);
  const visualDir = path.join(opts.runDir, "visual");
  await fsp.mkdir(visualDir, { recursive: true });

  const storageStateAbs = opts.config.auth.playwrightStorageState
    ? path.resolve(opts.projectRoot, opts.config.auth.playwrightStorageState)
    : undefined;
  const hasStorageState =
    storageStateAbs !== undefined && fs.existsSync(storageStateAbs);

  let browser: Browser | undefined;
  let context: BrowserContext | undefined;

  try {
    browser = await chromium.launch({
      channel: "chrome",
      headless: !opts.headed,
    });
    context = await browser.newContext({
      viewport,
      extraHTTPHeaders: opts.config.auth.headers,
      ...(hasStorageState ? { storageState: storageStateAbs } : {}),
    });

    if (opts.config.auth.cookies.length > 0) {
      const parsedCookies = parseCookiesForUrl(
        opts.config.auth.cookies,
        opts.config.targetUrl
      );
      if (parsedCookies.length > 0) {
        await context.addCookies(parsedCookies);
      }
    }

    const results: VisualCaptureItem[] = new Array(opts.routes.length);
    const routeEntries = opts.routes.map((route, i) => ({ route, i }));

    await runWithConcurrency(
      routeEntries,
      opts.concurrency ?? 3,
      async ({ route, i }) => {
        const zone = opts.routeZoneMap[route] ?? "regression_guard";
        opts.onRouteStart?.(route, zone);

        const routeKey = sanitizeRouteKey(route);
        const routeOutDir = path.join(visualDir, routeKey);
        await fsp.mkdir(routeOutDir, { recursive: true });

        const currentAbs = path.join(routeOutDir, "current.png");
        const diffAbs = path.join(routeOutDir, "diff.png");
        const cropAbs = path.join(routeOutDir, "crop.png");

        const consoleErrors: string[] = [];
        const networkErrors: string[] = [];

        const url = resolveRouteUrl(opts.config.targetUrl, route, opts.extraQuery);
        const page = await context!.newPage();
        try {
          page.on("console", (msg) => {
            if (msg.type() === "error") {
              const locUrl = msg.location()?.url ?? "";
              const text = msg.text();
              if (
                locUrl.endsWith("/favicon.ico") ||
                text.includes("favicon.ico") ||
                (locUrl.includes("localhost") &&
                  text ===
                    "Failed to load resource: the server responded with a status of 404 (Not Found)" &&
                  !networkErrors.some((e) => !e.includes("/favicon.ico")))
              ) {
                return;
              }
              consoleErrors.push(text);
            }
          });
          page.on("pageerror", (err) => {
            consoleErrors.push(err.message);
          });
          page.on("response", (res) => {
            if (res.status() >= 400) {
              try {
                if (new URL(res.url()).pathname === "/favicon.ico") return;
              } catch {
                // keep
              }
              networkErrors.push(`${res.status()} ${res.url()}`);
            }
          });
          page.on("requestfailed", (req) => {
            try {
              if (new URL(req.url()).pathname === "/favicon.ico") return;
            } catch {
              // keep
            }
            networkErrors.push(`FAILED ${req.url()} (${req.failure()?.errorText ?? "error"})`);
          });

          await page.goto(url, { waitUntil: "networkidle", timeout: 25_000 });
          await page.addStyleTag({ content: DISABLE_ANIMATIONS_CSS });
          await page.waitForTimeout(150);
          await page.screenshot({ path: currentAbs, fullPage: false });
        } finally {
          await page.close();
        }

        const currentAsset = path
          .relative(opts.stateDir, currentAbs)
          .replace(/\\/g, "/");

        opts.onLiveFrame?.({
          route,
          url,
          action: `Playwright 已采集 ${route} 视觉截图`,
          imageAsset: currentAsset,
        });

        const projectId = opts.projectId ?? "default";
        const existingBaseline = opts.repository.getBaseline(
          route,
          viewportKey,
          projectId
        );
        const baselineAbs = existingBaseline
          ? path.resolve(opts.stateDir, existingBaseline.imagePath)
          : undefined;

        const ignoreRecords = opts.repository.listIgnoreRegions(
          route,
          viewportKey,
          projectId
        );
        const ignoreBoxes: IgnoreRegionBox[] = ignoreRecords.map((r) => ({
          id: r.id,
          x1: r.x1,
          y1: r.y1,
          x2: r.x2,
          y2: r.y2,
          label: r.label,
        }));

        if (!existingBaseline || !baselineAbs || !fs.existsSync(baselineAbs)) {
          const saved = opts.repository.upsertBaseline({
            projectId,
            route,
            viewportKey,
            sourceImageAbsPath: currentAbs,
            approvedFromRunId: opts.runId,
          });
          const item: VisualCaptureItem = {
            route,
            zone,
            status: "BASELINE_INITIALIZED",
            diffPercentage: 0,
            diffDurationMs: 0,
            baselineAsset: saved.imagePath,
            currentAsset,
            boundingBoxes: [],
            ignoreRegionsApplied: ignoreBoxes,
            consoleErrors,
            networkErrors,
          };
          results[i] = item;
          opts.onRouteComplete?.(item);
          return;
        }

        // Copy baseline into run folder for immutable historical replay
        const runBaselineCopyAbs = path.join(routeOutDir, "baseline.png");
        await fsp.copyFile(baselineAbs, runBaselineCopyAbs);
        const baselineAsset = path
          .relative(opts.stateDir, runBaselineCopyAbs)
          .replace(/\\/g, "/");

        const tStart = Date.now();
        const diffRes = await compare(baselineAbs, currentAbs, diffAbs, {
          threshold: 0.1,
          antialiasing: true,
          failOnLayoutDiff: false,
          captureDiffLines: true,
          captureDiffCols: true,
          ...(ignoreRecords.length > 0
            ? {
                ignoreRegions: ignoreRecords.map((r) => ({
                  x1: r.x1,
                  y1: r.y1,
                  x2: r.x2,
                  y2: r.y2,
                })),
              }
            : {}),
        });
        const diffDurationMs = Date.now() - tStart;

        if (diffRes.match) {
          const item: VisualCaptureItem = {
            route,
            zone,
            status: "UNCHANGED",
            diffPercentage: 0,
            diffDurationMs,
            baselineAsset,
            currentAsset,
            boundingBoxes: [],
            ignoreRegionsApplied: ignoreBoxes,
            consoleErrors,
            networkErrors,
          };
          results[i] = item;
          opts.onRouteComplete?.(item);
          return;
        }

        const boundingBoxes =
          diffRes.reason === "pixel-diff"
            ? clusterLinesToBoxes(
                diffRes.diffLines,
                diffRes.diffCols,
                viewport.width,
                viewport.height
              )
            : [{ x: 0, y: 0, width: viewport.width, height: viewport.height }];

        const diffPercentage =
          diffRes.reason === "pixel-diff" ? Number(diffRes.diffPercentage.toFixed(3)) : 100;

        let diffOverlayAsset: string | undefined;
        let cropAsset: string | undefined;

        if (fs.existsSync(diffAbs)) {
          diffOverlayAsset = path
            .relative(opts.stateDir, diffAbs)
            .replace(/\\/g, "/");

          await createTriptychCrop({
            baselinePath: runBaselineCopyAbs,
            currentPath: currentAbs,
            diffPath: diffAbs,
            outCropPath: cropAbs,
            boxes: boundingBoxes,
            viewport,
          });
          cropAsset = path
            .relative(opts.stateDir, cropAbs)
            .replace(/\\/g, "/");
        }

        const item: VisualCaptureItem = {
          route,
          zone,
          status: "HAS_DIFF",
          diffPercentage,
          diffDurationMs,
          baselineAsset,
          currentAsset,
          diffOverlayAsset,
          cropAsset,
          boundingBoxes,
          ignoreRegionsApplied: ignoreBoxes,
          consoleErrors,
          networkErrors,
        };
        results[i] = item;
        opts.onRouteComplete?.(item);
      }
    );

    return results;
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}
