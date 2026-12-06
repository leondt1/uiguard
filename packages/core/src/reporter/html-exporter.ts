import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import sharp from "sharp";
import type { ProofBundle } from "../schema/proof-bundle.js";

const require = createRequire(import.meta.url);

export interface ExportHtmlOptions {
  stateDir: string;
  bundle: ProofBundle;
  outPath?: string;
  templateHtmlPath?: string;
}

export interface ExportHtmlResult {
  outPath: string;
  sizeBytes: number;
}

async function assetToWebpDataUri(
  stateDir: string,
  relAsset?: string
): Promise<string | undefined> {
  if (!relAsset) return undefined;
  if (relAsset.startsWith("data:")) return relAsset;

  const abs = path.resolve(stateDir, relAsset);
  const stateRoot = path.resolve(stateDir) + path.sep;
  if (!abs.startsWith(stateRoot) || !fs.existsSync(abs)) {
    return undefined;
  }

  try {
    const buf = await sharp(abs)
      .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    return `data:image/webp;base64,${buf.toString("base64")}`;
  } catch {
    // Fallback to raw PNG/JPEG data URI if sharp fails
    const raw = await fsp.readFile(abs);
    const mime = abs.endsWith(".jpg") || abs.endsWith(".jpeg") ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${raw.toString("base64")}`;
  }
}

export function resolveSingleFileTemplatePath(explicitPath?: string): string {
  if (explicitPath && fs.existsSync(explicitPath)) {
    return explicitPath;
  }

  // Try resolving relative to @uiguard/web workspace or package
  const candidates: string[] = [];
  try {
    const corePkgDir = path.dirname(require.resolve("../../package.json"));
    candidates.push(
      path.resolve(corePkgDir, "../web/dist-singlefile/index.html"),
      path.resolve(corePkgDir, "../web/dist-singlefile/report.html")
    );
  } catch {
    // ignore
  }

  // Also check relative to cwd / monorepo layout
  candidates.push(
    path.resolve(process.cwd(), "packages/web/dist-singlefile/index.html"),
    path.resolve(process.cwd(), "../web/dist-singlefile/index.html"),
    path.resolve(process.cwd(), "../../packages/web/dist-singlefile/index.html")
  );

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate single-file report template (packages/web/dist-singlefile/index.html). Run 'pnpm --filter @uiguard/web build:singlefile' first.`
  );
}

function escapeScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export async function exportSingleFileHtmlReport(
  options: ExportHtmlOptions
): Promise<ExportHtmlResult> {
  const templatePath = resolveSingleFileTemplatePath(options.templateHtmlPath);
  const templateHtml = await fsp.readFile(templatePath, "utf8");

  // Clone and inline all screenshot assets as compact WebP base64 URIs
  const inlinedBundle: ProofBundle = {
    ...options.bundle,
    bombadil: {
      ...options.bundle.bombadil,
      shrunkSteps: await Promise.all(
        options.bundle.bombadil.shrunkSteps.map(async (step) => ({
          ...step,
          screenshotAsset:
            (await assetToWebpDataUri(options.stateDir, step.screenshotAsset)) ??
            step.screenshotAsset,
        }))
      ),
    },
    visualDiffs: await Promise.all(
      options.bundle.visualDiffs.map(async (diff) => ({
        ...diff,
        baselineAsset: await assetToWebpDataUri(options.stateDir, diff.baselineAsset),
        currentAsset:
          (await assetToWebpDataUri(options.stateDir, diff.currentAsset)) ??
          diff.currentAsset,
        diffOverlayAsset: await assetToWebpDataUri(
          options.stateDir,
          diff.diffOverlayAsset
        ),
        cropAsset: await assetToWebpDataUri(options.stateDir, diff.cropAsset),
      }))
    ),
  };

  const payloadScript = `<script>window.__UIGUARD_REPORT__ = ${escapeScriptJson(inlinedBundle)};</script>`;

  let finalHtml: string;
  if (templateHtml.includes("<!-- __UIGUARD_REPORT_PAYLOAD__ -->")) {
    finalHtml = templateHtml.replace(
      "<!-- __UIGUARD_REPORT_PAYLOAD__ -->",
      payloadScript
    );
  } else if (templateHtml.includes("</head>")) {
    finalHtml = templateHtml.replace("</head>", `${payloadScript}\n</head>`);
  } else {
    finalHtml = `${payloadScript}\n${templateHtml}`;
  }

  const reportsDir = path.join(options.stateDir, "reports");
  await fsp.mkdir(reportsDir, { recursive: true });
  const outPath = options.outPath
    ? path.resolve(options.outPath)
    : path.join(reportsDir, `uiguard-${options.bundle.runId}.html`);
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, finalHtml, "utf8");

  const stat = await fsp.stat(outPath);
  return {
    outPath,
    sizeBytes: stat.size,
  };
}
