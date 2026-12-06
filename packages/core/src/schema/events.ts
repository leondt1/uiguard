import { EventEmitter } from "node:events";
import type { OverallVerdict, ProofBundle, RouteVerdict } from "./proof-bundle.js";

export type StageId = 1 | 2 | 3 | 4 | 5;

export interface LiveFrameEvent {
  type: "live_frame";
  runId: string;
  timestamp: string;
  source: "bombadil" | "playwright";
  stepIndex?: number;
  url: string;
  route?: string;
  action: string;
  imageAsset: string;
  clickPoint?: { x: number; y: number };
  viewport?: { width: number; height: number };
}

export type PipelineEvent =
  | {
      type: "run_started";
      runId: string;
      timestamp: string;
      targetUrl: string;
      routes: string[];
    }
  | {
      type: "stage_started";
      runId: string;
      timestamp: string;
      stage: StageId;
      name: string;
      message: string;
    }
  | {
      type: "stage_completed";
      runId: string;
      timestamp: string;
      stage: StageId;
      name: string;
      durationMs: number;
      costUsd: number;
      summary: string;
    }
  | {
      type: "stage_failed";
      runId: string;
      timestamp: string;
      stage: StageId;
      name: string;
      error: string;
    }
  | {
      type: "agent_event";
      runId: string;
      timestamp: string;
      stage: StageId;
      kind: "tool_start" | "tool_update" | "tool_end" | "info";
      toolName?: string;
      message: string;
      isError?: boolean;
      details?: unknown;
    }
  | {
      type: "bombadil_progress";
      runId: string;
      timestamp: string;
      status: "exploring" | "shrinking" | "extracting" | "passed" | "violated" | "error";
      message: string;
      rawStepCount?: number;
      shrunkStepCount?: number;
      violatedProperty?: string;
    }
  | {
      type: "route_started";
      runId: string;
      timestamp: string;
      route: string;
      zone: "expected" | "regression_guard";
    }
  | {
      type: "route_completed";
      runId: string;
      timestamp: string;
      route: string;
      verdict: RouteVerdict;
      diffPercentage: number;
    }
  | LiveFrameEvent
  | {
      type: "run_completed";
      runId: string;
      timestamp: string;
      overallVerdict: OverallVerdict;
      bundle: ProofBundle;
    }
  | {
      type: "run_failed";
      runId: string;
      timestamp: string;
      error: string;
    };

export class PipelineEventBus extends EventEmitter {
  emitEvent(event: PipelineEvent): void {
    this.emit("event", event);
    this.emit(event.runId, event);
  }

  onEvent(listener: (event: PipelineEvent) => void): () => void {
    this.on("event", listener);
    return () => {
      this.off("event", listener);
    };
  }

  onRunEvent(runId: string, listener: (event: PipelineEvent) => void): () => void {
    this.on(runId, listener);
    return () => {
      this.off(runId, listener);
    };
  }
}
