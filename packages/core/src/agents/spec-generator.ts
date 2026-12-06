import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { type AssistantMessage } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { execa } from "execa";
import { chromium } from "playwright";
import type { VerificationPlan } from "../analyzers/impact-analyzer.js";
import {
  resolveBombadilBin,
  resolveBombadilPackageDir,
} from "../runners/bombadil-runner.js";
import type { ResolvedUIGuardConfig } from "../schema/config.js";

const require = createRequire(import.meta.url);

export const MAX_SPEC_FIX_ATTEMPTS = 3;

export interface SpecGenerationResult {
  specPath: string;
  specSource: string;
  specTypecheckPassed: boolean;
  specAutoFixAttempts: number;
  usedDefaultFallback: boolean;
  fallbackReason?: string;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    totalUsd: number;
  };
}

export interface SpecGeneratorOptions {
  projectRoot: string;
  stateDir: string;
  runDir: string;
  targetUrl: string;
  config: ResolvedUIGuardConfig;
  plan: VerificationPlan;
  urlOnly?: boolean;
  onAgentEvent?: (evt: {
    kind: "tool_start" | "tool_update" | "tool_end" | "info";
    toolName?: string;
    message: string;
    isError?: boolean;
    details?: unknown;
  }) => void;
}

const DEFAULT_FALLBACK_SPEC = `export * from "@antithesishq/bombadil/browser/defaults";
`;

function resolveTscBin(): string {
  return require.resolve("typescript/bin/tsc");
}

async function ensureSpecsTsconfig(specsDir: string): Promise<string> {
  await fsp.mkdir(specsDir, { recursive: true });
  const bombadilDir = resolveBombadilPackageDir();
  const tsconfigPath = path.join(specsDir, "tsconfig.json");
  const tsconfig = {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      baseUrl: ".",
      paths: {
        "@antithesishq/bombadil": [path.join(bombadilDir, "dist/index.d.ts")],
        "@antithesishq/bombadil/actions": [path.join(bombadilDir, "dist/actions.d.ts")],
        "@antithesishq/bombadil/browser": [
          path.join(bombadilDir, "dist/browser/index.d.ts"),
        ],
        "@antithesishq/bombadil/browser/defaults": [
          path.join(bombadilDir, "dist/browser/defaults.d.ts"),
        ],
        "@antithesishq/bombadil/browser/defaults/actions": [
          path.join(bombadilDir, "dist/browser/defaults/actions.d.ts"),
        ],
        "@antithesishq/bombadil/browser/defaults/properties": [
          path.join(bombadilDir, "dist/browser/defaults/properties.d.ts"),
        ],
        "@antithesishq/bombadil/internal": [
          path.join(bombadilDir, "dist/internal.d.ts"),
        ],
      },
    },
    include: ["./*.ts"],
  };
  await fsp.writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 2) + "\n", "utf8");
  return tsconfigPath;
}

async function typecheckSpecsDir(
  specsDir: string,
  targetSpecFileName: string
): Promise<{ passed: boolean; output: string }> {
  const tsconfigPath = await ensureSpecsTsconfig(specsDir);
  const tscBin = resolveTscBin();
  const res = await execa(process.execPath, [tscBin, "--noEmit", "-p", tsconfigPath], {
    reject: false,
    timeout: 20_000,
  });

  if (res.exitCode === 0) {
    return { passed: true, output: "TypeScript check passed with 0 errors." };
  }

  const combined = `${res.stdout}\n${res.stderr}`.trim();
  const lines = combined
    .split(/\r?\n/)
    .filter((l) => l.includes(targetSpecFileName) || !l.includes(".spec.ts"));
  return {
    passed: false,
    output: (lines.length > 0 ? lines.join("\n") : combined).slice(0, 2000),
  };
}

function collectCandidateSourceFiles(
  projectRoot: string,
  config: ResolvedUIGuardConfig,
  plan: VerificationPlan
): string[] {
  const candidates = new Set<string>(plan.git.changedFiles);
  const rootsToScan = config.sourceDir
    ? [path.resolve(projectRoot, config.sourceDir)]
    : [
        path.resolve(projectRoot, "src"),
        path.resolve(projectRoot, "examples/target-app/src"),
      ];

  for (const dir of rootsToScan) {
    if (!fs.existsSync(dir)) continue;
    const walk = (current: string, depth: number) => {
      if (depth > 3) return;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (/\.(tsx?|jsx?|css)$/.test(entry.name)) {
          candidates.add(path.relative(projectRoot, full).replace(/\\/g, "/"));
        }
      }
    };
    walk(dir, 0);
  }

  return Array.from(candidates).slice(0, 30);
}

function aggregateAgentTokens(messages: readonly unknown[]) {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let totalUsd = 0;

  for (const msg of messages) {
    if (
      msg &&
      typeof msg === "object" &&
      (msg as AssistantMessage).role === "assistant" &&
      (msg as AssistantMessage).usage
    ) {
      const u = (msg as AssistantMessage).usage;
      input += u.input ?? 0;
      output += u.output ?? 0;
      cacheRead += u.cacheRead ?? 0;
      totalUsd += u.cost?.total ?? 0;
    }
  }

  return { input, output, cacheRead, totalUsd };
}

export async function generateAndValidateSpec(
  opts: SpecGeneratorOptions
): Promise<SpecGenerationResult> {
  const specsDir = path.join(opts.stateDir, "specs");
  await fsp.mkdir(specsDir, { recursive: true });

  // If user configured an explicit custom spec file, typecheck and use it directly.
  if (opts.config.bombadil.specPath) {
    const customAbs = path.resolve(opts.projectRoot, opts.config.bombadil.specPath);
    if (fs.existsSync(customAbs)) {
      const specSource = await fsp.readFile(customAbs, "utf8");
      const copiedName = "custom-active.spec.ts";
      const copiedAbs = path.join(specsDir, copiedName);
      await fsp.writeFile(copiedAbs, specSource, "utf8");
      const tc = await typecheckSpecsDir(specsDir, copiedName);
      if (tc.passed) {
        opts.onAgentEvent?.({
          kind: "info",
          message: `已使用项目自定义规则文件 ${opts.config.bombadil.specPath}（语法检查通过）`,
        });
        return {
          specPath: copiedAbs,
          specSource,
          specTypecheckPassed: true,
          specAutoFixAttempts: 0,
          usedDefaultFallback: false,
          tokens: { input: 0, output: 0, cacheRead: 0, totalUsd: 0 },
        };
      }
    }
  }

  const fallbackSpecPath = path.join(specsDir, "uiguard-fallback.spec.ts");
  const writeFallback = async (
    reason: string,
    attempts: number,
    tokens = { input: 0, output: 0, cacheRead: 0, totalUsd: 0 }
  ): Promise<SpecGenerationResult> => {
    await fsp.writeFile(fallbackSpecPath, DEFAULT_FALLBACK_SPEC, "utf8");
    opts.onAgentEvent?.({
      kind: "info",
      message: `已自动切换为默认健康检查规则：${reason}`,
    });
    return {
      specPath: fallbackSpecPath,
      specSource: DEFAULT_FALLBACK_SPEC,
      specTypecheckPassed: true,
      specAutoFixAttempts: attempts,
      usedDefaultFallback: true,
      fallbackReason: reason,
      tokens,
    };
  };

  const models = builtinModels();
  const plannerRef = opts.config.models.planner;
  const model = models.getModel(plannerRef.provider, plannerRef.id);
  const auth = await models.checkAuth(plannerRef.provider);

  if (!model || !auth) {
    return writeFallback(
      !model
        ? `Model ${plannerRef.provider}/${plannerRef.id} not found in pi-ai catalog`
        : `Missing API credentials for provider ${plannerRef.provider}`,
      0
    );
  }

  const generatedName = "uiguard-generated.spec.ts";
  const generatedSpecPath = path.join(specsDir, generatedName);
  const smokeTracePath = path.join(opts.runDir, "bombadil-smoke.trace");
  const candidateFiles = opts.urlOnly
    ? []
    : collectCandidateSourceFiles(opts.projectRoot, opts.config, opts.plan);

  async function inspectLiveDomSnapshot(): Promise<string> {
    let browser;
    try {
      browser = await chromium.launch({ channel: "chrome", headless: true });
      const ctx = await browser.newContext({
        viewport: opts.config.viewport,
        extraHTTPHeaders: opts.config.auth.headers,
      });
      const page = await ctx.newPage();
      await page.goto(opts.targetUrl, { waitUntil: "networkidle", timeout: 15_000 });
      const summary = await page.evaluate(() => {
        const title = document.title;
        const headings = Array.from(document.querySelectorAll("h1,h2,h3"))
          .map((el) => el.textContent?.trim())
          .filter(Boolean)
          .slice(0, 10);
        const buttons = Array.from(document.querySelectorAll("button, [role='button']"))
          .map((el) => ({
            text: el.textContent?.trim().slice(0, 40) ?? "",
            attrs: Array.from(el.attributes)
              .filter((a) => a.name.startsWith("data-") || a.name === "aria-label" || a.name === "id")
              .map((a) => `${a.name}=${a.value}`)
              .slice(0, 4),
          }))
          .slice(0, 20);
        const links = Array.from(document.querySelectorAll("a[href]"))
          .map((el) => ({
            text: el.textContent?.trim().slice(0, 40) ?? "",
            href: el.getAttribute("href") ?? "",
          }))
          .slice(0, 20);
        const inputs = Array.from(document.querySelectorAll("input, select, textarea"))
          .map((el) => ({
            tag: el.tagName.toLowerCase(),
            name: el.getAttribute("name") ?? el.getAttribute("placeholder") ?? "",
          }))
          .slice(0, 15);
        return { title, url: window.location.href, headings, buttons, links, inputs };
      });
      await ctx.close();
      return JSON.stringify(summary, null, 2);
    } catch (err) {
      return JSON.stringify({
        url: opts.targetUrl,
        note: `Live DOM snapshot unavailable: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      await browser?.close().catch(() => {});
    }
  }

  let writeAttempts = 0;
  let lastTypecheckPassed = false;
  let lastSmokePassed = false;
  let lastSpecSource = "";
  let circuitBroken = false;

  const readContextParams = obj({
    filePath: opt(
      str({
        description:
          "Optional relative source file path to inspect (from project root). Omit to list available files and git diff.",
      })
    ),
    startLine: opt(
      str({
        description: "Optional 1-based start line number when paging large files",
      })
    ),
  });

  const readProjectContextTool: AgentTool<typeof readContextParams> = {
    name: "read_project_context",
    label: "Read Project Context",
    description:
      "Read target application source files, git diff summary, or list candidate files to discover exact DOM selectors and data attributes.",
    parameters: readContextParams,
    execute: async (_id, params, _signal, onUpdate) => {
      onUpdate?.({
        content: [{ type: "text", text: `正在读取 ${params.filePath ?? "项目结构摘要"}...` }],
        details: { filePath: params.filePath ?? "summary" },
      });

      if (opts.urlOnly) {
        const liveDom = await inspectLiveDomSnapshot();
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  mode: "url_only_black_box",
                  targetUrl: opts.targetUrl,
                  intentSummary: opts.plan.git.intentSummary,
                  targetInvariants: opts.plan.targetInvariants,
                  liveDomSnapshot: JSON.parse(liveDom),
                },
                null,
                2
              ),
            },
          ],
          details: { mode: "url_only", targetUrl: opts.targetUrl },
        };
      }

      if (!params.filePath) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  targetUrl: opts.targetUrl,
                  intentSummary: opts.plan.git.intentSummary,
                  changedFiles: opts.plan.git.changedFiles,
                  targetInvariants: opts.plan.targetInvariants,
                  candidateSourceFiles: candidateFiles,
                },
                null,
                2
              ),
            },
          ],
          details: { candidateCount: candidateFiles.length },
        };
      }

      const abs = path.resolve(opts.projectRoot, params.filePath);
      const rootWithSep = path.resolve(opts.projectRoot) + path.sep;
      if (!abs.startsWith(rootWithSep) && abs !== path.resolve(opts.projectRoot)) {
        return {
          content: [{ type: "text", text: `Access denied outside project root: ${params.filePath}` }],
          details: { error: "path_outside_root" },
        };
      }

      try {
        const raw = await fsp.readFile(abs, "utf8");
        const lines = raw.split(/\r?\n/);
        const startLine = Math.max(1, Number.parseInt(params.startLine ?? "1", 10) || 1);
        const maxChars = 20000;
        let out = "";
        let lastLine = startLine - 1;
        for (let idx = startLine - 1; idx < lines.length; idx++) {
          const formatted = `${idx + 1}: ${lines[idx]}\n`;
          if (out.length + formatted.length > maxChars) {
            out += `\n// ... truncated at line ${idx + 1} of ${lines.length}. Pass startLine="${idx + 1}" to continue.`;
            break;
          }
          out += formatted;
          lastLine = idx + 1;
        }
        const header = `// File: ${params.filePath} (lines ${startLine}-${lastLine} of ${lines.length})\n`;
        return {
          content: [{ type: "text", text: header + out }],
          details: { filePath: params.filePath, bytes: raw.length, lines: lines.length },
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: `Could not read ${params.filePath}: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          details: { filePath: params.filePath, error: true },
        };
      }
    },
  };

  const writeSpecParams = obj({
    code: str({
      description:
        "Complete TypeScript source code for the Bombadil browser specification file.",
    }),
  });

  const writeAndTypecheckTool: AgentTool<typeof writeSpecParams> = {
    name: "write_and_typecheck_spec",
    label: "Write & Typecheck Spec",
    description:
      "Write the Bombadil spec file and run tsc --noEmit to verify types and imports.",
    parameters: writeSpecParams,
    execute: async (_id, params, _signal, onUpdate) => {
      writeAttempts += 1;
      lastSpecSource = params.code;
      lastSmokePassed = false;

      if (writeAttempts > MAX_SPEC_FIX_ATTEMPTS) {
        circuitBroken = true;
        return {
          content: [
            {
              type: "text",
              text: `CIRCUIT_BREAKER: Maximum ${MAX_SPEC_FIX_ATTEMPTS} spec write/fix attempts exceeded. Stop now.`,
            },
          ],
          details: { attempts: writeAttempts, circuitBroken: true },
        };
      }

      onUpdate?.({
        content: [{ type: "text", text: `正在检查第 ${writeAttempts}/${MAX_SPEC_FIX_ATTEMPTS} 版规则语法...` }],
        details: { attempt: writeAttempts },
      });

      await fsp.writeFile(generatedSpecPath, params.code, "utf8");
      const tc = await typecheckSpecsDir(specsDir, generatedName);
      lastTypecheckPassed = tc.passed;

      return {
        content: [
          {
            type: "text",
            text: tc.passed
              ? `TYPECHECK_PASSED (attempt ${writeAttempts}/${MAX_SPEC_FIX_ATTEMPTS}). Now call smoke_run_bombadil.`
              : `TYPECHECK_FAILED (attempt ${writeAttempts}/${MAX_SPEC_FIX_ATTEMPTS}):\n${tc.output}`,
          },
        ],
        details: {
          attempt: writeAttempts,
          specPath: generatedSpecPath,
          typecheckPassed: tc.passed,
          specPreview: params.code.slice(0, 600),
        },
      };
    },
  };

  const smokeRunParams = obj({
    reason: opt(str({ description: "Optional note on what this smoke test verifies" })),
  });

  const smokeRunTool: AgentTool<typeof smokeRunParams> = {
    name: "smoke_run_bombadil",
    label: "Smoke Run Bombadil",
    description:
      "Run a quick 5-second headless Bombadil smoke test to verify the spec executes cleanly against the target URL.",
    parameters: smokeRunParams,
    execute: async (_id, _params, _signal, onUpdate) => {
      if (!lastTypecheckPassed) {
        return {
          content: [
            {
              type: "text",
              text: "Cannot smoke-run before write_and_typecheck_spec passes.",
            },
          ],
          details: { skipped: true },
        };
      }

      onUpdate?.({
        content: [{ type: "text", text: `正在对 ${opts.targetUrl} 执行 5 秒快速试跑验证...` }],
        details: { targetUrl: opts.targetUrl },
      });

      const bombadilBin = resolveBombadilBin();
      const res = await execa(
        process.execPath,
        [
          bombadilBin,
          "browser",
          "test",
          "--headless",
          "--exit-on-violation",
          "--time-limit",
          "5s",
          "--width",
          String(opts.config.viewport.width),
          "--height",
          String(opts.config.viewport.height),
          "--output-path",
          smokeTracePath,
          "--output-path-overwrite",
          opts.targetUrl,
          generatedSpecPath,
        ],
        { reject: false, timeout: 30_000 }
      );

      // Clean up temporary smoke trace
      await fsp.rm(smokeTracePath, { force: true }).catch(() => {});

      const stdoutTail = res.stdout.slice(-800).trim();
      const stderrTail = res.stderr.slice(-800).trim();
      const okForExplore = res.exitCode === 0 || res.exitCode === 2;
      lastSmokePassed = okForExplore;

      const logPath = path.join(opts.runDir, "smoke-run.log");
      await fsp.writeFile(
        logPath,
        `exitCode=${res.exitCode}\n--- STDOUT ---\n${res.stdout}\n--- STDERR ---\n${res.stderr}\n`,
        "utf8"
      );

      return {
        content: [
          {
            type: "text",
            text: okForExplore
              ? `SMOKE_PASSED (exitCode=${res.exitCode}). Spec is valid and ready for full exploration. Finish now and summarize the generated spec.`
              : `SMOKE_FAILED (exitCode=${res.exitCode}):\n${stderrTail || stdoutTail}`,
          },
        ],
        details: {
          exitCode: res.exitCode,
          okForExplore,
          logPath,
        },
      };
    },
  };

  const agent = new Agent({
    streamFn: (m, ctx, streamOpts) => models.streamSimple(m, ctx, streamOpts),
    beforeToolCall: async ({ toolCall }) => {
      if (circuitBroken) {
        return {
          block: true,
          reason: "Circuit breaker tripped after 3 attempts.",
          terminate: true,
        };
      }
      if (toolCall.name === "write_and_typecheck_spec" && writeAttempts >= MAX_SPEC_FIX_ATTEMPTS) {
        circuitBroken = true;
        return {
          block: true,
          reason: `Circuit breaker: already attempted ${MAX_SPEC_FIX_ATTEMPTS} spec writes.`,
          terminate: true,
        };
      }
      return undefined;
    },
    initialState: {
      systemPrompt: [
        "You are UIGuard's Bombadil LTL specification generator.",
        "Your job is to inspect the target frontend source code and generate a concise, valid TypeScript Bombadil browser specification.",
        "",
        "STRICT BOMBARDIL API RULES:",
        '1. Import temporal operators (`always`, `eventually`, `not`, `now`, `next`) from `"@antithesishq/bombadil"`.',
        '2. Import `extract` (and optionally `actions`) from `"@antithesishq/bombadil/browser"`.',
        '3. Always re-export default properties & actions: `export * from "@antithesishq/bombadil/browser/defaults";`',
        "4. Every `extract((state) => ...)` callback receives `state: { document, window, ... }` and MUST return plain JSON-serializable values (strings, numbers, booleans, arrays, plain objects — never DOM nodes or undefined!).",
        "5. Export properties as `export const myProp = always(() => ...);` reading `.current` on extracted cells inside the `always` callback.",
        "6. Keep properties true during initial load/loading states if relevant, and guard against missing optional elements.",
        "",
        "WORKFLOW:",
        "1. Call `read_project_context` (first without filePath, then read the relevant UI source file like App.tsx or route component) to inspect real data attributes/selectors.",
        "2. Call `write_and_typecheck_spec` with the complete spec.",
        "3. Once typecheck passes, call `smoke_run_bombadil` once. If smoke fails or typecheck fails, fix and retry (max 3 total writes).",
        "4. As soon as both typecheck and smoke pass, stop and output a 1-sentence summary.",
      ].join("\n"),
      model,
      tools: [readProjectContextTool, writeAndTypecheckTool, smokeRunTool],
    },
  });

  const toolDisplayName = (name: string): string => {
    switch (name) {
      case "read_project_context":
        return "读取页面信息";
      case "write_and_typecheck_spec":
        return "编写并校验交互规则";
      case "smoke_run_bombadil":
        return "快速试跑校验";
      default:
        return name;
    }
  };

  const unsubscribe = agent.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      opts.onAgentEvent?.({
        kind: "tool_start",
        toolName: event.toolName,
        message: `正在执行：${toolDisplayName(event.toolName)}`,
      });
    } else if (event.type === "tool_execution_update") {
      const txt =
        event.partialResult?.content
          ?.filter(
            (c: { type: string; text?: string }): c is { type: "text"; text: string } =>
              c.type === "text" && typeof c.text === "string"
          )
          .map((c: { type: "text"; text: string }) => c.text)
          .join(" ") ?? "";
      if (txt) {
        opts.onAgentEvent?.({
          kind: "tool_update",
          toolName: event.toolName,
          message: txt,
          details: event.partialResult?.details,
        });
      }
    } else if (event.type === "tool_execution_end") {
      opts.onAgentEvent?.({
        kind: "tool_end",
        toolName: event.toolName,
        message: `已完成：${toolDisplayName(event.toolName)}`,
        isError: event.isError,
        details: event.result?.details,
      });
    }
  });

  try {
    await agent.prompt(
      [
        `Generate a Bombadil browser spec for ${opts.targetUrl}.`,
        `Git intent: ${opts.plan.git.intentSummary}`,
        `Target invariants: ${opts.plan.targetInvariants.join(", ")}`,
        `Candidate files: ${candidateFiles.join(", ")}`,
      ].join("\n")
    );
  } catch (err) {
    unsubscribe();
    const tokens = aggregateAgentTokens(agent.state.messages);
    return writeFallback(
      `Spec generation agent failed: ${err instanceof Error ? err.message : String(err)}`,
      writeAttempts,
      tokens
    );
  }

  unsubscribe();
  const tokens = aggregateAgentTokens(agent.state.messages);

  const lastAssistant = [...agent.state.messages]
    .reverse()
    .find((m) => (m as AssistantMessage).role === "assistant") as
    | AssistantMessage
    | undefined;
  if (lastAssistant?.stopReason === "error" && (!lastTypecheckPassed || !lastSmokePassed)) {
    return writeFallback(
      `Planner LLM error: ${lastAssistant.errorMessage ?? "unknown error"}`,
      writeAttempts,
      tokens
    );
  }

  if (lastTypecheckPassed && lastSmokePassed && fs.existsSync(generatedSpecPath)) {
    return {
      specPath: generatedSpecPath,
      specSource: lastSpecSource,
      specTypecheckPassed: true,
      specAutoFixAttempts: Math.max(0, writeAttempts - 1),
      usedDefaultFallback: false,
      tokens,
    };
  }

  // If typecheck passed cleanly even if agent stopped before calling smoke, run one final check
  if (lastTypecheckPassed && !lastSmokePassed && fs.existsSync(generatedSpecPath)) {
    const bombadilBin = resolveBombadilBin();
    const res = await execa(
      process.execPath,
      [
        bombadilBin,
        "browser",
        "test",
        "--headless",
        "--exit-on-violation",
        "--time-limit",
        "5s",
        "--width",
        String(opts.config.viewport.width),
        "--height",
        String(opts.config.viewport.height),
        "--output-path",
        smokeTracePath,
        "--output-path-overwrite",
        opts.targetUrl,
        generatedSpecPath,
      ],
      { reject: false, timeout: 30_000 }
    );
    await fsp.rm(smokeTracePath, { force: true }).catch(() => {});
    if (res.exitCode === 0 || res.exitCode === 2) {
      return {
        specPath: generatedSpecPath,
        specSource: lastSpecSource,
        specTypecheckPassed: true,
        specAutoFixAttempts: Math.max(0, writeAttempts - 1),
        usedDefaultFallback: false,
        tokens,
      };
    }
  }

  return writeFallback(
    `Generated spec did not pass typecheck & smoke validation within ${MAX_SPEC_FIX_ATTEMPTS} attempts`,
    Math.min(writeAttempts, MAX_SPEC_FIX_ATTEMPTS),
    tokens
  );
}
