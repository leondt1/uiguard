import type { ProofBundle } from "../schema/proof-bundle.js";

export interface CompactMcpDiagnostic {
  runId: string;
  overallVerdict: ProofBundle["overallVerdict"];
  branch: string;
  intentSummary: string;
  durationMs: number;
  costUsd: number;
  workbenchUrl?: string;
  bombadil: {
    status: ProofBundle["bombadil"]["status"];
    violatedProperty?: string;
    rawStepCount?: number;
    shrunkStepCount: number;
    shrinkFallback?: boolean;
    steps: Array<{
      index: number;
      timestampMs: number;
      action: string;
      url: string;
      consoleErrors: string[];
      isViolationStep: boolean;
    }>;
    aiRootCause?: string;
    suggestedFix?: string;
    errorMessage?: string;
  };
  visualRegressions: Array<{
    route: string;
    zone: "expected" | "regression_guard";
    verdict: string;
    confidence: number;
    diffPercentage: number;
    boundingBoxes: ProofBundle["visualDiffs"][number]["boundingBoxes"];
    aiSummary: string;
    suspectedCause?: string;
    suggestedFix?: string;
    hitlStatus: string;
  }>;
  expectedChanges: Array<{
    route: string;
    diffPercentage: number;
    aiSummary: string;
  }>;
  unchangedCount: number;
  baselineInitializedCount: number;
}

export function formatMcpDiagnostic(
  bundle: ProofBundle,
  options: { workbenchUrl?: string } = {}
): {
  summaryText: string;
  structured: CompactMcpDiagnostic;
} {
  const regressions = bundle.visualDiffs.filter(
    (d) =>
      (d.verdict === "BREAKING_REGRESSION" || d.verdict === "NEEDS_REVIEW") &&
      d.hitlStatus !== "approved_baseline" &&
      d.hitlStatus !== "ignored_noise"
  );

  const expected = bundle.visualDiffs.filter(
    (d) => d.verdict === "EXPECTED_CHANGE"
  );

  const unchangedCount = bundle.visualDiffs.filter(
    (d) => d.verdict === "UNCHANGED"
  ).length;
  const baselineInitializedCount = bundle.visualDiffs.filter(
    (d) => d.verdict === "BASELINE_INITIALIZED"
  ).length;

  const structured: CompactMcpDiagnostic = {
    runId: bundle.runId,
    overallVerdict: bundle.overallVerdict,
    branch: bundle.git.branch,
    intentSummary: bundle.git.intentSummary,
    durationMs: bundle.metrics.durationMs,
    costUsd: bundle.metrics.tokens.totalUsd,
    ...(options.workbenchUrl ? { workbenchUrl: options.workbenchUrl } : {}),
    bombadil: {
      status: bundle.bombadil.status,
      ...(bundle.bombadil.violatedProperty
        ? { violatedProperty: bundle.bombadil.violatedProperty }
        : {}),
      ...(bundle.bombadil.rawStepCount !== undefined
        ? { rawStepCount: bundle.bombadil.rawStepCount }
        : {}),
      shrunkStepCount: bundle.bombadil.shrunkSteps.length,
      ...(bundle.bombadil.shrinkFallback !== undefined
        ? { shrinkFallback: bundle.bombadil.shrinkFallback }
        : {}),
      steps: bundle.bombadil.shrunkSteps.map((s) => ({
        index: s.index,
        timestampMs: s.timestampMs,
        action: s.action,
        url: s.url,
        consoleErrors: s.consoleErrors,
        isViolationStep: s.isViolationStep,
      })),
      ...(bundle.bombadil.aiRootCause
        ? { aiRootCause: bundle.bombadil.aiRootCause }
        : {}),
      ...(bundle.bombadil.suggestedFix
        ? { suggestedFix: bundle.bombadil.suggestedFix }
        : {}),
      ...(bundle.bombadil.errorMessage
        ? { errorMessage: bundle.bombadil.errorMessage }
        : {}),
    },
    visualRegressions: regressions.map((r) => ({
      route: r.route,
      zone: r.zone,
      verdict: r.verdict,
      confidence: r.confidence,
      diffPercentage: r.diffPercentage,
      boundingBoxes: r.boundingBoxes,
      aiSummary: r.aiSummary,
      ...(r.suspectedCause ? { suspectedCause: r.suspectedCause } : {}),
      ...(r.suggestedFix ? { suggestedFix: r.suggestedFix } : {}),
      hitlStatus: r.hitlStatus,
    })),
    expectedChanges: expected.map((e) => ({
      route: e.route,
      diffPercentage: e.diffPercentage,
      aiSummary: e.aiSummary,
    })),
    unchangedCount,
    baselineInitializedCount,
  };

  const lines: string[] = [
    `UIGuard Run ${bundle.runId} — Verdict: ${bundle.overallVerdict}`,
    `Duration: ${(bundle.metrics.durationMs / 1000).toFixed(1)}s | AI Cost: $${bundle.metrics.tokens.totalUsd.toFixed(4)} (${bundle.metrics.tokens.input + bundle.metrics.tokens.output} tok)`,
    `Intent: ${bundle.git.intentSummary}`,
  ];

  if (bundle.bombadil.status === "violated") {
    lines.push("");
    lines.push(
      `[Bombadil Invariant Violation] ${bundle.bombadil.violatedProperty ?? "invariant"} (${bundle.bombadil.rawStepCount ?? "?"} -> ${bundle.bombadil.shrunkSteps.length} steps)`
    );
    for (const s of bundle.bombadil.shrunkSteps) {
      const mark = s.isViolationStep ? " [VIOLATION]" : "";
      lines.push(`  ${s.index}. (+${s.timestampMs}ms) ${s.action}${mark}`);
      if (s.consoleErrors.length > 0) {
        lines.push(`     Console errors: ${s.consoleErrors.join(" | ")}`);
      }
    }
    if (bundle.bombadil.aiRootCause) {
      lines.push(`  Root Cause: ${bundle.bombadil.aiRootCause}`);
    }
    if (bundle.bombadil.suggestedFix) {
      lines.push(`  Suggested Fix: ${bundle.bombadil.suggestedFix}`);
    }
  } else if (bundle.bombadil.status === "error") {
    lines.push("");
    lines.push(`[Bombadil Error] ${bundle.bombadil.errorMessage ?? "Execution error"}`);
  }

  if (regressions.length > 0) {
    lines.push("");
    lines.push(`[Visual Regressions (${regressions.length})]`);
    for (const r of regressions) {
      lines.push(
        `  - ${r.route} (${r.zone}, ${r.verdict}, diff=${r.diffPercentage.toFixed(2)}%): ${r.aiSummary}`
      );
      if (r.suspectedCause) lines.push(`    Cause: ${r.suspectedCause}`);
      if (r.suggestedFix) lines.push(`    Fix: ${r.suggestedFix}`);
    }
  }

  if (expected.length > 0) {
    lines.push("");
    lines.push(
      `[Expected Changes (${expected.length})]: ${expected.map((e) => `${e.route} (${e.diffPercentage.toFixed(2)}%)`).join(", ")}`
    );
  }

  lines.push("");
  lines.push(
    `[Clean Routes]: ${unchangedCount} unchanged, ${baselineInitializedCount} baseline initialized`
  );
  if (options.workbenchUrl) {
    lines.push(`Workbench: ${options.workbenchUrl}`);
  }

  return {
    summaryText: lines.join("\n"),
    structured,
  };
}
