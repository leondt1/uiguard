import {
  arr,
  bool,
  lit,
  map,
  num,
  obj,
  oneOf,
  opt,
  str,
  unknown,
  type Static,
} from "@earendil-works/pi-schema";

export const OverallVerdictSchema = oneOf([
  "PASS",
  "REGRESSION_DETECTED",
  "NEEDS_REVIEW",
  "ENV_ERROR",
]);

export const RouteVerdictSchema = oneOf([
  "UNCHANGED",
  "BASELINE_INITIALIZED",
  "EXPECTED_CHANGE",
  "BREAKING_REGRESSION",
  "NEEDS_REVIEW",
]);

export const HitlStatusSchema = oneOf([
  "pending",
  "approved_baseline",
  "confirmed_bug",
  "ignored_noise",
]);

export const BoundingBoxSchema = obj({
  x: num(),
  y: num(),
  width: num(),
  height: num(),
});

export const IgnoreRegionBoxSchema = obj({
  id: opt(str()),
  x1: num(),
  y1: num(),
  x2: num(),
  y2: num(),
  label: str(),
});

export const ShrunkTraceStepSchema = obj({
  index: num(),
  timestampMs: num(),
  action: str(),
  url: str(),
  screenshotAsset: str(),
  extractedState: map(unknown()),
  consoleErrors: arr(str()),
  isViolationStep: bool(),
});

export const StageTraceSchema = obj({
  stage: num(),
  name: str(),
  status: oneOf(["pending", "running", "completed", "failed", "skipped"]),
  durationMs: num(),
  tokensInput: opt(num()),
  tokensOutput: opt(num()),
  costUsd: num(),
  summary: str(),
});

export const VisualDiffItemSchema = obj({
  route: str(),
  zone: oneOf(["expected", "regression_guard"]),
  verdict: RouteVerdictSchema,
  confidence: num(),
  diffPercentage: num(),
  diffDurationMs: opt(num()),
  baselineAsset: opt(str()),
  currentAsset: str(),
  diffOverlayAsset: opt(str()),
  cropAsset: opt(str()),
  boundingBoxes: arr(BoundingBoxSchema),
  ignoreRegionsApplied: opt(arr(IgnoreRegionBoxSchema)),
  aiSummary: str(),
  suspectedCause: opt(str()),
  suggestedFix: opt(str()),
  consoleErrors: opt(arr(str())),
  networkErrors: opt(arr(str())),
  hitlStatus: HitlStatusSchema,
});

export const ProjectModeSchema = oneOf(["repo", "url_only"]);

export const ProofBundleSchema = obj({
  schemaVersion: lit("1.0"),
  runId: str(),
  createdAt: str(),
  projectId: opt(str()),
  projectName: opt(str()),
  projectMode: opt(ProjectModeSchema),
  targetUrl: opt(str()),
  viewport: opt(
    obj({
      width: num(),
      height: num(),
    })
  ),
  git: obj({
    branch: str(),
    baseRef: str(),
    commitSha: str(),
    changedFiles: arr(str()),
    intentSummary: str(),
  }),
  overallVerdict: OverallVerdictSchema,
  metrics: obj({
    durationMs: num(),
    invariantPassed: num(),
    invariantFailed: num(),
    unexpectedRegressions: num(),
    expectedChanges: num(),
    unchangedRoutes: opt(num()),
    baselineInitializedRoutes: opt(num()),
    zeroTokenRatio: opt(num()),
    tokens: obj({
      input: num(),
      output: num(),
      cacheRead: opt(num()),
      totalUsd: num(),
    }),
  }),
  stages: opt(arr(StageTraceSchema)),
  bombadil: obj({
    status: oneOf(["passed", "violated", "error", "skipped"]),
    specPath: str(),
    specSource: opt(str()),
    specTypecheckPassed: opt(bool()),
    specAutoFixAttempts: num(),
    usedDefaultFallback: bool(),
    fallbackReason: opt(str()),
    shrinkFallback: opt(bool()),
    shrinkFallbackReason: opt(str()),
    violatedProperty: opt(str()),
    rawStepCount: opt(num()),
    shrunkSteps: arr(ShrunkTraceStepSchema),
    aiRootCause: opt(str()),
    suggestedFix: opt(str()),
    errorMessage: opt(str()),
  }),
  visualDiffs: arr(VisualDiffItemSchema),
});

export type OverallVerdict = Static<typeof OverallVerdictSchema>;
export type RouteVerdict = Static<typeof RouteVerdictSchema>;
export type HitlStatus = Static<typeof HitlStatusSchema>;
export type ProjectMode = Static<typeof ProjectModeSchema>;
export type BoundingBox = Static<typeof BoundingBoxSchema>;
export type IgnoreRegionBox = Static<typeof IgnoreRegionBoxSchema>;
export type ShrunkTraceStep = Static<typeof ShrunkTraceStepSchema>;
export type StageTrace = Static<typeof StageTraceSchema>;
export type VisualDiffItem = Static<typeof VisualDiffItemSchema>;
export type ProofBundle = Static<typeof ProofBundleSchema>;
