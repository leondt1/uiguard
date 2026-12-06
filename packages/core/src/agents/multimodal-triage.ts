import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  type AssistantMessage,
  type ImageContent,
  type TextContent,
  type ToolCall,
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { compile } from "@earendil-works/pi-schema";
import type { VerificationPlan } from "../analyzers/impact-analyzer.js";
import type { VisualCaptureItem } from "../runners/visual-runner.js";
import type { ResolvedUIGuardConfig } from "../schema/config.js";
import type { ShrunkTraceStep, VisualDiffItem } from "../schema/proof-bundle.js";
import {
  BombadilTriageSchema,
  TriageVerdictSchema,
  type BombadilTriage,
  type TriageVerdict,
} from "../schema/triage.js";
import type { UIGuardRepository } from "../storage/repository.js";

export interface TriageResult {
  visualDiffs: VisualDiffItem[];
  bombadilDiagnosis?: BombadilTriage;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    totalUsd: number;
  };
}

const triageValidator = compile(TriageVerdictSchema, { coerce: true });
const bombadilTriageValidator = compile(BombadilTriageSchema, { coerce: true });

function addUsage(
  acc: { input: number; output: number; cacheRead: number; totalUsd: number },
  msg: AssistantMessage | undefined
): void {
  if (!msg?.usage) return;
  acc.input += msg.usage.input ?? 0;
  acc.output += msg.usage.output ?? 0;
  acc.cacheRead += msg.usage.cacheRead ?? 0;
  acc.totalUsd += msg.usage.cost?.total ?? 0;
}

async function completeWithRetry(
  fn: () => Promise<AssistantMessage>,
  maxAttempts = 3
): Promise<AssistantMessage> {
  let lastMsg: AssistantMessage | undefined;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fn();
      if (res.stopReason !== "error") {
        return res;
      }
      lastMsg = res;
    } catch (err) {
      lastErr = err;
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  if (lastMsg) return lastMsg;
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function extractToolArgs(
  msg: AssistantMessage,
  toolName: string
): Record<string, unknown> | undefined {
  const tc = msg.content.find(
    (block): block is ToolCall =>
      block.type === "toolCall" && block.name === toolName
  );
  if (tc && tc.arguments && typeof tc.arguments === "object") {
    return tc.arguments as Record<string, unknown>;
  }
  // Fallback: try parsing JSON from text block if model replied inline
  const textBlock = msg.content.find(
    (block): block is TextContent => block.type === "text"
  );
  if (textBlock?.text) {
    const jsonMatch = textBlock.text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function fallbackVisualVerdict(
  item: VisualCaptureItem,
  reason: string
): TriageVerdict {
  if (item.zone === "expected") {
    return {
      verdict: "EXPECTED_CHANGE",
      confidence: 0.6,
      summary: `Route ${item.route} is in expected change zone with ${item.diffPercentage.toFixed(2)}% diff (${reason}).`,
      suspectedCause: item.route,
      suggestedFixPrompt: "Review change visually in workbench.",
    };
  }
  return {
    verdict: "BREAKING_REGRESSION",
    confidence: 0.7,
    summary: `Non-target route ${item.route} changed by ${item.diffPercentage.toFixed(2)}% (${reason}).`,
    suspectedCause: `Unintended change impacting ${item.route}`,
    suggestedFixPrompt: `Inspect ${item.route} visual regression (${item.diffPercentage.toFixed(2)}% diff) and scope styles to target components.`,
  };
}

export async function runMultimodalTriage(params: {
  stateDir: string;
  projectId?: string;
  config: ResolvedUIGuardConfig;
  plan: VerificationPlan;
  visualCaptures: VisualCaptureItem[];
  bombadilStatus: "passed" | "violated" | "error" | "skipped";
  violatedProperty?: string;
  shrunkSteps: ShrunkTraceStep[];
  repository: UIGuardRepository;
  onRouteTriaged?: (item: VisualDiffItem) => void;
}): Promise<TriageResult> {
  const tokens = { input: 0, output: 0, cacheRead: 0, totalUsd: 0 };
  const models = builtinModels();
  const visionRef = params.config.models.vision;
  const model = models.getModel(visionRef.provider, visionRef.id);
  const auth = await models.checkAuth(visionRef.provider);

  const visualDiffs: VisualDiffItem[] = [];

  for (const capture of params.visualCaptures) {
    const hasRuntimeError =
      capture.consoleErrors.length > 0 || capture.networkErrors.length > 0;

    // Tier 0: zero-token deterministic pass when pixels match or baseline is initialized
    if (capture.status === "BASELINE_INITIALIZED") {
      const item: VisualDiffItem = {
        route: capture.route,
        zone: capture.zone,
        verdict: "BASELINE_INITIALIZED",
        confidence: 1,
        diffPercentage: 0,
        diffDurationMs: capture.diffDurationMs,
        baselineAsset: capture.baselineAsset,
        currentAsset: capture.currentAsset,
        boundingBoxes: [],
        ignoreRegionsApplied: capture.ignoreRegionsApplied,
        aiSummary: "首次运行已建立初始视觉基线（0 Token），可在工作台确认。",
        consoleErrors: capture.consoleErrors,
        networkErrors: capture.networkErrors,
        hitlStatus: "pending",
      };
      visualDiffs.push(item);
      params.onRouteTriaged?.(item);
      continue;
    }

    if (capture.status === "UNCHANGED" && !hasRuntimeError) {
      const item: VisualDiffItem = {
        route: capture.route,
        zone: capture.zone,
        verdict: "UNCHANGED",
        confidence: 1,
        diffPercentage: 0,
        diffDurationMs: capture.diffDurationMs,
        baselineAsset: capture.baselineAsset,
        currentAsset: capture.currentAsset,
        boundingBoxes: [],
        ignoreRegionsApplied: capture.ignoreRegionsApplied,
        aiSummary: "零差异自动放行（0 Token）",
        consoleErrors: capture.consoleErrors,
        networkErrors: capture.networkErrors,
        hitlStatus: "pending",
      };
      visualDiffs.push(item);
      params.onRouteTriaged?.(item);
      continue;
    }

    // Tier 1: Multimodal AI Triage with cropped triptych image
    if (!model || !auth) {
      const fb = fallbackVisualVerdict(
        capture,
        !model ? "vision model unavailable" : "missing API key"
      );
      const item: VisualDiffItem = {
        route: capture.route,
        zone: capture.zone,
        verdict: fb.verdict,
        confidence: fb.confidence,
        diffPercentage: capture.diffPercentage,
        diffDurationMs: capture.diffDurationMs,
        baselineAsset: capture.baselineAsset,
        currentAsset: capture.currentAsset,
        diffOverlayAsset: capture.diffOverlayAsset,
        cropAsset: capture.cropAsset,
        boundingBoxes: capture.boundingBoxes,
        ignoreRegionsApplied: capture.ignoreRegionsApplied,
        aiSummary: fb.summary,
        suspectedCause: fb.suspectedCause,
        suggestedFix: fb.suggestedFixPrompt,
        consoleErrors: capture.consoleErrors,
        networkErrors: capture.networkErrors,
        hitlStatus: "pending",
      };
      visualDiffs.push(item);
      params.onRouteTriaged?.(item);
      continue;
    }

    const recentMemories = params.repository.getRecentRouteMemories(
      capture.route,
      5,
      params.projectId ?? "default"
    );
    const memorySummary =
      recentMemories.length > 0
        ? recentMemories
            .map(
              (m) =>
                `- [${m.decision}] ${m.reason ?? m.patternFingerprint ?? "no note"}`
            )
            .join("\n")
        : "None";

    const imageRel = capture.cropAsset ?? capture.diffOverlayAsset ?? capture.currentAsset;
    const imageAbs = path.join(params.stateDir, imageRel);
    const contentParts: Array<TextContent | ImageContent> = [
      {
        type: "text",
        text: [
          `Inspect this UI visual difference and classify it by calling submit_visual_verdict.`,
          `Note on the image: if it is a 3-panel triptych, Left = Approved Baseline, Middle = Current HEAD, Right = odiff Highlight.`,
          ``,
          `Route: ${capture.route}`,
          `Partition Zone: ${capture.zone} (${
            capture.zone === "expected"
              ? "PR appears to touch files associated with this route"
              : "Regression Guard route — NOT expected to break"
          })`,
          `Diff Percentage: ${capture.diffPercentage.toFixed(2)}%`,
          `Bounding Boxes (x,y,w,h): ${JSON.stringify(capture.boundingBoxes)}`,
          `Git Intent Summary: ${params.plan.git.intentSummary}`,
          `Changed Files: ${params.plan.git.changedFiles.join(", ") || "unspecified"}`,
          `Global Style/Layout Impact Flag: ${params.plan.globalImpact}`,
          `Console Errors: ${capture.consoleErrors.length > 0 ? capture.consoleErrors.join(" | ") : "none"}`,
          `Network Errors: ${capture.networkErrors.length > 0 ? capture.networkErrors.join(" | ") : "none"}`,
          `Recent HITL Decisions on ${capture.route}:\n${memorySummary}`,
        ].join("\n"),
      },
    ];

    if (fs.existsSync(imageAbs) && model.input.includes("image")) {
      const b64 = (await fsp.readFile(imageAbs)).toString("base64");
      contentParts.push({
        type: "image",
        data: b64,
        mimeType: "image/png",
      });
    }

    let parsedVerdict: TriageVerdict;
    try {
      const msg = await completeWithRetry(() =>
        models.completeSimple(model, {
          systemPrompt:
            "You are UIGuard's multimodal visual regression judge. Compare the baseline, current, and diff panels carefully against the PR intent and partition zone. Always submit your judgment by calling the `submit_visual_verdict` tool. Be concise and accurate in Chinese or English.",
          messages: [
            {
              role: "user",
              content: contentParts,
              timestamp: Date.now(),
            },
          ],
          tools: [
            {
              name: "submit_visual_verdict",
              description: "Submit structured visual regression verdict.",
              parameters: TriageVerdictSchema,
            },
          ],
        })
      );
      addUsage(tokens, msg);

      const rawArgs = extractToolArgs(msg, "submit_visual_verdict");
      const validated = rawArgs ? triageValidator.parse(rawArgs) : undefined;
      if (validated?.ok) {
        parsedVerdict = {
          ...validated.value,
          confidence: Math.max(0, Math.min(1, validated.value.confidence)),
        };
      } else {
        parsedVerdict = fallbackVisualVerdict(
          capture,
          msg.errorMessage ?? "unstructured AI response"
        );
      }
    } catch (err) {
      parsedVerdict = fallbackVisualVerdict(
        capture,
        err instanceof Error ? err.message : String(err)
      );
    }

    const item: VisualDiffItem = {
      route: capture.route,
      zone: capture.zone,
      verdict: parsedVerdict.verdict,
      confidence: parsedVerdict.confidence,
      diffPercentage: capture.diffPercentage,
      diffDurationMs: capture.diffDurationMs,
      baselineAsset: capture.baselineAsset,
      currentAsset: capture.currentAsset,
      diffOverlayAsset: capture.diffOverlayAsset,
      cropAsset: capture.cropAsset,
      boundingBoxes: capture.boundingBoxes,
      ignoreRegionsApplied: capture.ignoreRegionsApplied,
      aiSummary: parsedVerdict.summary,
      suspectedCause: parsedVerdict.suspectedCause,
      suggestedFix: parsedVerdict.suggestedFixPrompt,
      consoleErrors: capture.consoleErrors,
      networkErrors: capture.networkErrors,
      hitlStatus: "pending",
    };
    visualDiffs.push(item);
    params.onRouteTriaged?.(item);
  }

  // Optional Tier 1 diagnosis for Bombadil invariant violation
  let bombadilDiagnosis: BombadilTriage | undefined;
  if (params.bombadilStatus === "violated" && params.shrunkSteps.length > 0 && model && auth) {
    const stepsText = params.shrunkSteps
      .map(
        (s) =>
          `Step ${s.index} (+${s.timestampMs}ms): ${s.action} @ ${s.url} | violation=${s.isViolationStep} | state=${JSON.stringify(s.extractedState)} | consoleErrors=${JSON.stringify(s.consoleErrors)}`
      )
      .join("\n");

    const violationStep =
      params.shrunkSteps.find((s) => s.isViolationStep) ??
      params.shrunkSteps[params.shrunkSteps.length - 1];
    const parts: Array<TextContent | ImageContent> = [
      {
        type: "text",
        text: [
          `Bombadil found a UI invariant violation: ${params.violatedProperty ?? "unknown"}`,
          `Git Intent: ${params.plan.git.intentSummary}`,
          `Shrunk Minimal Reproduction Steps:`,
          stepsText,
          `Call submit_violation_diagnosis with a crisp rootCause and suggestedFix.`,
        ].join("\n"),
      },
    ];

    if (violationStep?.screenshotAsset && model.input.includes("image")) {
      const screenAbs = path.join(params.stateDir, violationStep.screenshotAsset);
      if (fs.existsSync(screenAbs)) {
        const mimeType = screenAbs.endsWith(".png") ? "image/png" : "image/jpeg";
        parts.push({
          type: "image",
          data: (await fsp.readFile(screenAbs)).toString("base64"),
          mimeType,
        });
      }
    }

    try {
      const msg = await completeWithRetry(() =>
        models.completeSimple(model, {
          systemPrompt:
            "You diagnose minimal Bombadil UI trace violations. Always call `submit_violation_diagnosis`.",
          messages: [{ role: "user", content: parts, timestamp: Date.now() }],
          tools: [
            {
              name: "submit_violation_diagnosis",
              description: "Submit root cause and fix instruction for the Bombadil invariant violation.",
              parameters: BombadilTriageSchema,
            },
          ],
        })
      );
      addUsage(tokens, msg);
      const rawArgs = extractToolArgs(msg, "submit_violation_diagnosis");
      const validated = rawArgs ? bombadilTriageValidator.parse(rawArgs) : undefined;
      if (validated?.ok) {
        bombadilDiagnosis = validated.value;
      }
    } catch {
      // Non-fatal fallback below
    }

    if (!bombadilDiagnosis) {
      bombadilDiagnosis = {
        rootCause: `Invariant "${params.violatedProperty ?? "unknown"}" failed after ${params.shrunkSteps.length} steps (${violationStep?.action ?? "unknown action"}).`,
        suggestedFix: `Reproduce with the ${params.shrunkSteps.length}-step trace and fix the state synchronization bug causing ${params.violatedProperty ?? "the violation"}.`,
      };
    }
  }

  return {
    visualDiffs,
    bombadilDiagnosis,
    tokens,
  };
}
