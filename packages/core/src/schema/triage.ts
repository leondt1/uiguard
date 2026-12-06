import { num, obj, oneOf, str, type Static } from "@earendil-works/pi-schema";

export const TriageVerdictSchema = obj({
  verdict: oneOf(["EXPECTED_CHANGE", "BREAKING_REGRESSION", "NEEDS_REVIEW"], {
    description:
      "EXPECTED_CHANGE if the visual change directly matches the PR intent in an expected zone; BREAKING_REGRESSION if it is an unintended layout/style defect or occurs in a regression_guard route; NEEDS_REVIEW if ambiguous.",
  }),
  confidence: num({
    description: "Confidence score between 0 and 1",
  }),
  summary: str({
    description: "One-sentence concise diagnosis in Chinese or English describing what changed and whether it is a regression",
  }),
  suspectedCause: str({
    description: "Likely file, CSS rule, or component causing the visual difference",
  }),
  suggestedFixPrompt: str({
    description: "Concise, actionable prompt for a Coding Agent to fix the regression (or 'No fix needed' if expected change)",
  }),
});

export type TriageVerdict = Static<typeof TriageVerdictSchema>;

export const BombadilTriageSchema = obj({
  rootCause: str({
    description: "Concise explanation of the state or interaction race causing the Bombadil invariant violation",
  }),
  suggestedFix: str({
    description: "Actionable fix instruction for a Coding Agent",
  }),
});

export type BombadilTriage = Static<typeof BombadilTriageSchema>;
