import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  analyzeChangeImpact,
  type VerificationPlan,
} from "../analyzers/impact-analyzer.js";
import {
  generateAndValidateSpec,
  type SpecGenerationResult,
} from "../agents/spec-generator.js";
import { runMultimodalTriage } from "../agents/multimodal-triage.js";
import { initializeUIGuardRuntime } from "../runtime/env-and-proxy.js";
import {
  runBombadilExploration,
  type BombadilRunResult,
} from "../runners/bombadil-runner.js";
import {
  runVisualVerification,
  type VisualCaptureItem,
} from "../runners/visual-runner.js";
import {
  getStateDir,
  loadUIGuardConfig,
  resolveRouteUrl,
  type ResolvedUIGuardConfig,
} from "../schema/config.js";
import { PipelineEventBus, type StageId } from "../schema/events.js";
import type {
  OverallVerdict,
  ProofBundle,
  StageTrace,
} from "../schema/proof-bundle.js";
import { openUIGuardDatabase } from "../storage/db.js";
import {
  DEFAULT_PROJECT_ID,
  projectToResolvedConfig,
  UIGuardRepository,
} from "../storage/repository.js";

export interface VerificationRunOptions {
  projectRoot?: string;
  projectId?: string;
  runId?: string;
  targetUrlOverride?: string;
  routesOverride?: string[];
  baseRefOverride?: string;
  expectedRoutesOverride?: string[];
  changedFilesOverride?: string[];
  intentOverride?: string;
  extraQuery?: Record<string, string>;
  mode?: "quick" | "full";
  skipBombadil?: boolean;
  headed?: boolean;
  eventBus?: PipelineEventBus;
}

export function generateRunId(): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "_",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const rand = crypto.randomBytes(2).toString("hex");
  return `run_${stamp}_${rand}`;
}

function countDeclaredInvariants(specSource: string): number {
  const matches = specSource.match(/export\s+const\s+[A-Za-z0-9_]+\s*=/g);
  const customCount = matches ? matches.length : 0;
  const includesDefaults = specSource.includes("@antithesishq/bombadil/browser/defaults");
  return Math.max(1, (includesDefaults ? 4 : 0) + customCount);
}

export class VerificationPipeline {
  private readonly eventBus: PipelineEventBus;

  constructor(eventBus?: PipelineEventBus) {
    this.eventBus = eventBus ?? new PipelineEventBus();
  }

  getEventBus(): PipelineEventBus {
    return this.eventBus;
  }

  async run(options: VerificationRunOptions = {}): Promise<ProofBundle> {
    const workspaceRoot = path.resolve(options.projectRoot ?? process.cwd());
    initializeUIGuardRuntime(workspaceRoot);

    const runId = options.runId ?? generateRunId();
    const stateDir = getStateDir(workspaceRoot);
    const runDir = path.join(stateDir, "runs", runId);
    await fsp.mkdir(runDir, { recursive: true });

    const dbHandle = openUIGuardDatabase(stateDir);
    const repository = new UIGuardRepository(dbHandle.db, stateDir);

    const diskConfig = await loadUIGuardConfig(workspaceRoot);
    const requestedProjectId = options.projectId ?? DEFAULT_PROJECT_ID;
    let projectRecord = repository.getProject(requestedProjectId);
    if (!projectRecord && requestedProjectId === DEFAULT_PROJECT_ID) {
      projectRecord = repository.ensureDefaultProject(workspaceRoot, diskConfig);
    }
    if (!projectRecord) {
      dbHandle.close();
      throw new Error(`Project not found: ${requestedProjectId}`);
    }

    const baseConfig =
      projectRecord.id === DEFAULT_PROJECT_ID && !options.projectId
        ? diskConfig
        : projectToResolvedConfig(projectRecord);
    const urlOnly = projectRecord.mode === "url_only";
    const effectiveRepoRoot =
      !urlOnly && projectRecord.repoPath
        ? path.resolve(projectRecord.repoPath)
        : workspaceRoot;

    const config: ResolvedUIGuardConfig = {
      ...baseConfig,
      targetUrl: (options.targetUrlOverride ?? baseConfig.targetUrl).replace(/\/+$/, ""),
      baseRef: options.baseRefOverride ?? baseConfig.baseRef,
      routes:
        options.routesOverride && options.routesOverride.length > 0
          ? options.routesOverride
          : baseConfig.routes,
      bombadil: {
        ...baseConfig.bombadil,
        timeLimit:
          options.mode === "quick" ? "12s" : baseConfig.bombadil.timeLimit,
        enabled: options.skipBombadil ? false : baseConfig.bombadil.enabled,
      },
    };

    const bus = options.eventBus ?? this.eventBus;
    const tRunStart = Date.now();
    const createdAt = new Date(tRunStart).toISOString();

    const stages: StageTrace[] = [];

    const emit = (
      event:
        | Omit<Parameters<PipelineEventBus["emitEvent"]>[0], "runId" | "timestamp">
        | Parameters<PipelineEventBus["emitEvent"]>[0]
    ) => {
      bus.emitEvent({
        ...event,
        runId,
        timestamp: new Date().toISOString(),
      } as Parameters<PipelineEventBus["emitEvent"]>[0]);
    };

    const startStage = (stage: StageId, name: string, message: string) => {
      emit({ type: "stage_started", stage, name, message });
      return Date.now();
    };

    const finishStage = (
      stage: StageId,
      name: string,
      t0: number,
      summary: string,
      tokens?: { input?: number; output?: number; totalUsd?: number }
    ) => {
      const durationMs = Date.now() - t0;
      const costUsd = tokens?.totalUsd ?? 0;
      stages.push({
        stage,
        name,
        status: "completed",
        durationMs,
        tokensInput: tokens?.input,
        tokensOutput: tokens?.output,
        costUsd,
        summary,
      });
      emit({
        type: "stage_completed",
        stage,
        name,
        durationMs,
        costUsd,
        summary,
      });
    };

    try {
      emit({
        type: "run_started",
        targetUrl: config.targetUrl,
        routes: config.routes,
      });

      const placeholderBundle: ProofBundle = {
        schemaVersion: "1.0",
        runId,
        createdAt,
        projectId: projectRecord.id,
        projectName: projectRecord.name,
        projectMode: projectRecord.mode,
        targetUrl: config.targetUrl,
        viewport: config.viewport,
        git: {
          branch: "unknown",
          baseRef: config.baseRef,
          commitSha: "pending",
          changedFiles: [],
          intentSummary: "正在运行测试...",
        },
        overallVerdict: "NEEDS_REVIEW",
        metrics: {
          durationMs: 0,
          invariantPassed: 0,
          invariantFailed: 0,
          unexpectedRegressions: 0,
          expectedChanges: 0,
          tokens: { input: 0, output: 0, totalUsd: 0 },
        },
        stages: [],
        bombadil: {
          status: "skipped",
          specPath: "",
          specAutoFixAttempts: 0,
          usedDefaultFallback: false,
          shrunkSteps: [],
        },
        visualDiffs: [],
      };
      repository.createRunningRun({
        id: runId,
        projectId: projectRecord.id,
        branch: urlOnly ? "black-box" : "pending",
        commitSha: urlOnly ? "live-url" : "pending",
        bundle: placeholderBundle,
      });

      // ────────────────────────────────────────────────────────────────────────
      // Stage 1: Change Impact & Route Partitioning (Zero Token)
      // ────────────────────────────────────────────────────────────────────────
      const t1 = startStage(
        1,
        "划定测试范围与页面分区",
        urlOnly
          ? `正在准备纯网址黑盒巡检（共 ${config.routes.length} 个页面）...`
          : "正在分析代码改动与页面依赖关系..."
      );
      const plan: VerificationPlan = await analyzeChangeImpact(effectiveRepoRoot, config, {
        routes: config.routes,
        expectedRoutesOverride: options.expectedRoutesOverride,
        changedFilesOverride: options.changedFilesOverride,
        intentOverride: options.intentOverride,
        baseRefOverride: options.baseRefOverride,
        urlOnly,
      });

      const routesToVerify =
        options.mode === "quick" && plan.expectedChangeRoutes.length > 0 && !plan.globalImpact
          ? plan.expectedChangeRoutes
          : config.routes;

      finishStage(
        1,
        "划定测试范围与页面分区",
        t1,
        `改动文件 ${plan.git.changedFiles.length} 个${plan.globalImpact ? "（含全局样式）" : ""}；预期改动 ${plan.expectedChangeRoutes.length} 页、防回归保护 ${plan.regressionGuardRoutes.length} 页（扫描 ${plan.dependencyModuleCount} 个模块）`
      );

      // ────────────────────────────────────────────────────────────────────────
      // Stage 2: Controlled Bombadil Rule Generation & Repair (pi-agent-core)
      // ────────────────────────────────────────────────────────────────────────
      const bombadilEntryRoute =
        config.bombadil.entryRoute ??
        plan.expectedChangeRoutes[0] ??
        routesToVerify[0] ??
        "/";
      const bombadilTargetUrl = resolveRouteUrl(
        config.targetUrl,
        bombadilEntryRoute,
        options.extraQuery
      );

      let specResult: SpecGenerationResult;
      const t2 = startStage(
        2,
        "AI 生成交互检查规则",
        config.bombadil.enabled
          ? `正在为 ${bombadilTargetUrl} 生成并校验交互测试规则...`
          : "已关闭自动交互探索，跳过规则生成。"
      );

      if (config.bombadil.enabled) {
        specResult = await generateAndValidateSpec({
          projectRoot: effectiveRepoRoot,
          stateDir,
          runDir,
          targetUrl: bombadilTargetUrl,
          config,
          plan,
          urlOnly,
          onAgentEvent: (evt) => {
            emit({
              type: "agent_event",
              stage: 2,
              kind: evt.kind,
              toolName: evt.toolName,
              message: evt.message,
              isError: evt.isError,
              details: evt.details,
            });
          },
        });
        finishStage(
          2,
          "AI 生成交互检查规则",
          t2,
          specResult.usedDefaultFallback
            ? `已自动使用默认健康检查规则（${specResult.fallbackReason ?? "兜底模式"}）`
            : `交互规则已通过语法检查与试跑（自动修正 ${specResult.specAutoFixAttempts} 次）`,
          specResult.tokens
        );
      } else {
        specResult = {
          specPath: "",
          specSource: "",
          specTypecheckPassed: false,
          specAutoFixAttempts: 0,
          usedDefaultFallback: false,
          tokens: { input: 0, output: 0, cacheRead: 0, totalUsd: 0 },
        };
        finishStage(2, "AI 生成交互检查规则", t2, "已跳过");
      }

      // ────────────────────────────────────────────────────────────────────────
      // Stage 3: Deterministic Zero-Token Parallel Execution
      // ────────────────────────────────────────────────────────────────────────
      const t3 = startStage(
        3,
        "本地双轨并行测试（交互探索 + 视觉对比）",
        `正在本地并行执行自动交互探索与 ${routesToVerify.length} 个页面的像素级视觉对比...`
      );

      const bombadilPromise: Promise<BombadilRunResult | { status: "skipped" }> =
        config.bombadil.enabled
          ? runBombadilExploration({
              targetUrl: bombadilTargetUrl,
              specPath: specResult.specPath,
              runDir,
              stateDir,
              viewport: config.viewport,
              timeLimit: config.bombadil.timeLimit,
              shrinkTimeLimit: config.bombadil.shrinkTimeLimit,
              shrinkParallelism: config.bombadil.shrinkParallelism,
              headed: options.headed,
              headers: config.auth.headers,
              cookies: config.auth.cookies,
              onProgress: (p) => {
                emit({
                  type: "bombadil_progress",
                  status: p.status,
                  message: p.message,
                  rawStepCount: p.rawStepCount,
                  shrunkStepCount: p.shrunkStepCount,
                  violatedProperty: p.violatedProperty,
                });
              },
              onLiveFrame: (frame) => {
                emit({
                  type: "live_frame",
                  source: "bombadil",
                  stepIndex: frame.stepIndex,
                  url: frame.url,
                  action: frame.action,
                  imageAsset: frame.imageAsset,
                  clickPoint: frame.clickPoint,
                  viewport: config.viewport,
                });
              },
            })
          : Promise.resolve({ status: "skipped" as const });

      const visualPromise = runVisualVerification({
        projectRoot: effectiveRepoRoot,
        projectId: projectRecord.id,
        stateDir,
        runDir,
        runId,
        config,
        routes: routesToVerify,
        routeZoneMap: plan.routeZoneMap,
        repository,
        extraQuery: options.extraQuery,
        headed: options.headed,
        onRouteStart: (route, zone) => {
          emit({ type: "route_started", route, zone });
        },
        onLiveFrame: (frame) => {
          emit({
            type: "live_frame",
            source: "playwright",
            url: frame.url,
            route: frame.route,
            action: frame.action,
            imageAsset: frame.imageAsset,
            viewport: config.viewport,
          });
        },
        onRouteComplete: (item) => {
          emit({
            type: "route_completed",
            route: item.route,
            verdict:
              item.status === "UNCHANGED"
                ? "UNCHANGED"
                : item.status === "BASELINE_INITIALIZED"
                  ? "BASELINE_INITIALIZED"
                  : "NEEDS_REVIEW",
            diffPercentage: item.diffPercentage,
          });
        },
      });

      const [bombadilSettled, visualSettled] = await Promise.allSettled([
        bombadilPromise,
        visualPromise,
      ]);

      let bombadilRes:
        | BombadilRunResult
        | { status: "skipped" }
        | { status: "error"; errorMessage: string; shrinkFallback: false; shrunkSteps: [] };
      if (bombadilSettled.status === "fulfilled") {
        bombadilRes = bombadilSettled.value;
      } else {
        bombadilRes = {
          status: "error",
          errorMessage:
            bombadilSettled.reason instanceof Error
              ? bombadilSettled.reason.message
              : String(bombadilSettled.reason),
          shrinkFallback: false,
          shrunkSteps: [],
        };
      }

      let visualCaptures: VisualCaptureItem[] = [];
      let visualError: string | undefined;
      if (visualSettled.status === "fulfilled") {
        visualCaptures = visualSettled.value;
      } else {
        visualError =
          visualSettled.reason instanceof Error
            ? visualSettled.reason.message
            : String(visualSettled.reason);
      }

      const diffRoutesCount = visualCaptures.filter((v) => v.status === "HAS_DIFF").length;
      const zeroDiffCount = visualCaptures.filter(
        (v) => v.status === "UNCHANGED" || v.status === "BASELINE_INITIALIZED"
      ).length;

      const bombadilStatusLabel =
        bombadilRes.status === "passed"
          ? "通过"
          : bombadilRes.status === "violated"
            ? "发现异常"
            : bombadilRes.status === "skipped"
              ? "已跳过"
              : "运行异常";

      finishStage(
        3,
        "本地双轨并行测试（交互探索 + 视觉对比）",
        t3,
        visualError
          ? `视觉截图运行异常：${visualError}`
          : `交互探索：${bombadilStatusLabel}；视觉对比：${zeroDiffCount} 页无变化直接放行，${diffRoutesCount} 页检测到画面差异`
      );

      // ────────────────────────────────────────────────────────────────────────
      // Stage 4: Tiered Multimodal Vision Triage (pi-ai)
      // ────────────────────────────────────────────────────────────────────────
      const t4 = startStage(
        4,
        "AI 按需看图分析",
        diffRoutesCount > 0 || bombadilRes.status === "violated"
          ? `正在请多模态 AI 分析 ${diffRoutesCount} 处画面差异${bombadilRes.status === "violated" ? "与交互异常根因" : ""}...`
          : "所有页面完全一致，无需调用 AI，0 费用直接放行。"
      );

      const shrunkSteps =
        "shrunkSteps" in bombadilRes ? bombadilRes.shrunkSteps : [];
      const violatedProperty =
        "violatedProperty" in bombadilRes
          ? bombadilRes.violatedProperty
          : undefined;

      const triage = await runMultimodalTriage({
        stateDir,
        projectId: projectRecord.id,
        config,
        plan,
        visualCaptures,
        bombadilStatus: bombadilRes.status,
        violatedProperty,
        shrunkSteps,
        repository,
        onRouteTriaged: (item) => {
          emit({
            type: "route_completed",
            route: item.route,
            verdict: item.verdict,
            diffPercentage: item.diffPercentage,
          });
        },
      });

      const unexpectedRegressions = triage.visualDiffs.filter(
        (d) => d.verdict === "BREAKING_REGRESSION"
      ).length;
      const expectedChanges = triage.visualDiffs.filter(
        (d) => d.verdict === "EXPECTED_CHANGE"
      ).length;
      const needsReviewCount = triage.visualDiffs.filter(
        (d) => d.verdict === "NEEDS_REVIEW"
      ).length;
      const unchangedRoutes = triage.visualDiffs.filter(
        (d) => d.verdict === "UNCHANGED"
      ).length;
      const baselineInitializedRoutes = triage.visualDiffs.filter(
        (d) => d.verdict === "BASELINE_INITIALIZED"
      ).length;

      finishStage(
        4,
        "AI 按需看图分析",
        t4,
        `意外回归 ${unexpectedRegressions} 处，预期改版 ${expectedChanges} 处，待复核 ${needsReviewCount} 处，画面无变化自动通过 ${unchangedRoutes + baselineInitializedRoutes} 页`,
        triage.tokens
      );

      // ────────────────────────────────────────────────────────────────────────
      // Stage 5: Persistence & ProofBundle Synthesis
      // ────────────────────────────────────────────────────────────────────────
      const t5 = startStage(
        5,
        "保存测试报告",
        "正在将本次测试结果与截图写入本地数据库..."
      );

      const declaredInvariants = config.bombadil.enabled
        ? countDeclaredInvariants(specResult.specSource)
        : 0;
      let invariantPassed = 0;
      let invariantFailed = 0;
      if (bombadilRes.status === "passed") {
        invariantPassed = declaredInvariants;
      } else if (bombadilRes.status === "violated") {
        invariantFailed = 1;
        invariantPassed = Math.max(0, declaredInvariants - 1);
      } else if (bombadilRes.status === "error") {
        invariantFailed = 1;
      }

      let overallVerdict: OverallVerdict = "PASS";
      if (visualError || bombadilRes.status === "error") {
        overallVerdict = "ENV_ERROR";
      } else if (bombadilRes.status === "violated" || unexpectedRegressions > 0) {
        overallVerdict = "REGRESSION_DETECTED";
      } else if (needsReviewCount > 0) {
        overallVerdict = "NEEDS_REVIEW";
      }

      const totalTokensInput = specResult.tokens.input + triage.tokens.input;
      const totalTokensOutput = specResult.tokens.output + triage.tokens.output;
      const totalCacheRead =
        specResult.tokens.cacheRead + triage.tokens.cacheRead;
      const totalUsd = Number(
        (specResult.tokens.totalUsd + triage.tokens.totalUsd).toFixed(6)
      );

      const zeroTokenRoutes = unchangedRoutes + baselineInitializedRoutes;
      const zeroTokenRatio =
        triage.visualDiffs.length > 0
          ? Number((zeroTokenRoutes / triage.visualDiffs.length).toFixed(2))
          : 1;

      const stage5Ms = Date.now() - t5;
      stages.push({
        stage: 5,
        name: "保存测试报告",
        status: "completed",
        durationMs: stage5Ms,
        costUsd: 0,
        summary: `已将测试记录 ${runId} 保存至本地数据库与报告文件`,
      });

      const totalDurationMs = Date.now() - tRunStart;

      const bundle: ProofBundle = {
        schemaVersion: "1.0",
        runId,
        createdAt,
        projectId: projectRecord.id,
        projectName: projectRecord.name,
        projectMode: projectRecord.mode,
        targetUrl: config.targetUrl,
        viewport: config.viewport,
        git: {
          branch: plan.git.branch,
          baseRef: plan.git.baseRef,
          commitSha: plan.git.commitSha,
          changedFiles: plan.git.changedFiles,
          intentSummary: plan.git.intentSummary,
        },
        overallVerdict,
        metrics: {
          durationMs: totalDurationMs,
          invariantPassed,
          invariantFailed,
          unexpectedRegressions,
          expectedChanges,
          unchangedRoutes,
          baselineInitializedRoutes,
          zeroTokenRatio,
          tokens: {
            input: totalTokensInput,
            output: totalTokensOutput,
            cacheRead: totalCacheRead,
            totalUsd,
          },
        },
        stages,
        bombadil: {
          status: bombadilRes.status,
          specPath: specResult.specPath
            ? path.relative(stateDir, specResult.specPath).replace(/\\/g, "/")
            : "",
          specSource: specResult.specSource || undefined,
          specTypecheckPassed: specResult.specTypecheckPassed,
          specAutoFixAttempts: specResult.specAutoFixAttempts,
          usedDefaultFallback: specResult.usedDefaultFallback,
          fallbackReason: specResult.fallbackReason,
          shrinkFallback:
            "shrinkFallback" in bombadilRes
              ? bombadilRes.shrinkFallback
              : undefined,
          shrinkFallbackReason:
            "shrinkFallbackReason" in bombadilRes
              ? bombadilRes.shrinkFallbackReason
              : undefined,
          violatedProperty,
          rawStepCount:
            "rawStepCount" in bombadilRes
              ? bombadilRes.rawStepCount
              : undefined,
          shrunkSteps,
          aiRootCause: triage.bombadilDiagnosis?.rootCause,
          suggestedFix: triage.bombadilDiagnosis?.suggestedFix,
          errorMessage:
            "errorMessage" in bombadilRes
              ? bombadilRes.errorMessage
              : visualError,
        },
        visualDiffs: triage.visualDiffs,
      };

      const bundlePath = path.join(runDir, "proof-bundle.json");
      await fsp.writeFile(
        bundlePath,
        JSON.stringify(bundle, null, 2) + "\n",
        "utf8"
      );
      repository.saveCompletedRun(bundle);

      emit({
        type: "stage_completed",
        stage: 5,
        name: "保存测试报告",
        durationMs: stage5Ms,
        costUsd: 0,
        summary: `已保存本次测试结果（${runId}）`,
      });
      emit({
        type: "run_completed",
        overallVerdict,
        bundle,
      });

      return bundle;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      repository.markRunFailed(runId);
      emit({ type: "run_failed", error: message });
      throw err;
    } finally {
      dbHandle.close();
    }
  }
}
