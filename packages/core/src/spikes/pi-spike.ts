import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { obj, str } from "@earendil-works/pi-schema";

const diffToolParams = obj({
  route: str({ description: "Route path to inspect" }),
});

const inspectRouteTool: AgentTool<typeof diffToolParams> = {
  name: "inspect_route_metadata",
  label: "Inspect Route Metadata",
  description: "Returns deterministic route metadata for verification planning.",
  parameters: diffToolParams,
  execute: async (_toolCallId, params, _signal, onUpdate) => {
    onUpdate?.({
      content: [{ type: "text", text: `Scanning ${params.route}...` }],
      details: { phase: "scanning", route: params.route },
    });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            route: params.route,
            zone: params.route === "/dashboard" ? "regression_guard" : "expected",
          }),
        },
      ],
      details: { scannedAt: new Date().toISOString(), route: params.route },
    };
  },
};

async function main() {
  const models = builtinModels();
  const modelId = process.env.UIGUARD_PLANNER_MODEL || "gpt-6.2-sol";
  const model = models.getModel("openai", modelId);
  if (!model) {
    throw new Error(`Could not resolve OpenAI ${modelId} model from @earendil-works/pi-ai`);
  }

  console.log("[pi-spike] Resolved OpenAI model via @earendil-works/pi-ai@1.8.0:", {
    provider: model.provider,
    id: model.id,
    api: model.api,
    inputModalities: model.input,
    costPerMillion: model.cost,
  });

  const agent = new Agent({
    streamFn: (m, ctx, opts) => models.streamSimple(m, ctx, opts),
    initialState: {
      systemPrompt:
        "You are UIGuard verification planner. Call inspect_route_metadata for /dashboard and reply with one sentence.",
      model,
      tools: [inspectRouteTool],
    },
  });

  agent.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      console.log(`[pi-spike] tool_execution_start -> ${event.toolName}`);
    } else if (event.type === "tool_execution_end") {
      console.log(`[pi-spike] tool_execution_end -> ${event.toolName} (error=${event.isError})`);
    }
  });

  console.log("[pi-spike] Agent initialized with pi-schema tool:", inspectRouteTool.name);

  if (!process.env.OPENAI_API_KEY) {
    console.log(
      "[pi-spike] OPENAI_API_KEY is not set; skipping live OpenAI roundtrip. SDK wiring & model resolution verified OK."
    );
    return;
  }

  await agent.prompt("Inspect /dashboard and summarize its verification zone.");
  const lastMsg = agent.state.messages[agent.state.messages.length - 1];
  console.log("[pi-spike] Live OpenAI response:", JSON.stringify(lastMsg, null, 2));
}

main().catch((err) => {
  console.error("[pi-spike] Failed:", err);
  process.exit(1);
});
