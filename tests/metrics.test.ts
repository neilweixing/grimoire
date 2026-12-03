import { describe, expect, it } from "vitest";
import {
  summarizeConversation,
  chatMessageSchema,
  type ChatMessage,
} from "../packages/grimoire-core/src/index";
import { RunMetricsCollector } from "../apps/grimoire-agent/src/sessions/metrics";
import {
  assistantMessage,
  demoModel,
} from "../apps/grimoire-agent/src/demo/demo";
import { modelContextWindow } from "../apps/grimoire-agent/src/providers/agent";

function recordCall(
  collector: RunMetricsCollector,
  rawUsage?: Record<string, unknown>,
) {
  collector.observe({ type: "turn_start" });
  const message = assistantMessage(demoModel);
  collector.observe({ type: "message_start", message });
  if (rawUsage)
    collector.observeProviderEvent({ response: { usage: rawUsage } });
  message.usage = {
    ...message.usage,
    input: 40,
    output: 20,
    cacheRead: 60,
    totalTokens: 120,
  };
  message.durationMs = 200;
  collector.observe({ type: "message_end", message });
}

const usage = {
  input_tokens: 100,
  output_tokens: 20,
  input_tokens_details: { cached_tokens: 60 },
};
const messageWithMetrics = (
  metrics: ReturnType<RunMetricsCollector["snapshot"]>,
): ChatMessage => ({
  id: "assistant",
  role: "assistant",
  status: "complete",
  content: [],
  metrics,
});

describe("provider-backed run metrics", () => {
  it("refreshes model context after a live switch without discarding run totals", () => {
    const collector = new RunMetricsCollector("model-a", "provider", 1000);
    recordCall(collector, usage);
    collector.setModel("model-b", "provider", 64000);
    expect(collector.snapshot()).toMatchObject({
      model: "model-b",
      contextWindow: 64000,
      contextInputTokens: null,
      modelCalls: 1,
      totalTokens: 120,
    });
    recordCall(collector, usage);
    expect(collector.snapshot()).toMatchObject({
      model: "model-b",
      contextWindow: 64000,
      contextInputTokens: 100,
      modelCalls: 2,
      totalTokens: 240,
      usageComplete: true,
    });
  });

  it("counts calls and tools and calculates cache and context denominators", () => {
    const collector = new RunMetricsCollector(
      "model",
      "provider",
      1000,
      () => 500,
    );
    recordCall(collector, usage);
    collector.observe({
      type: "tool_execution_start",
      toolCallId: "tool",
      toolName: "inspect_dataset",
      args: {},
    });
    const metrics = collector.snapshot();
    expect(metrics).toMatchObject({
      modelCalls: 1,
      toolCalls: 1,
      totalTokens: 120,
      contextInputTokens: 100,
      usageComplete: true,
      cacheComplete: true,
    });
    const stats = summarizeConversation([
      {
        id: "user",
        role: "user",
        status: "complete",
        content: [{ type: "text", text: "Hello" }],
      },
      messageWithMetrics(metrics),
    ]);
    expect(stats).toMatchObject({
      rounds: 1,
      steps: 2,
      tokensPerSecond: 100,
      cacheHitRate: 0.6,
      contextUsedPercent: 10,
    });
  });

  it("does not confuse Pi's zero defaults with reported provider usage", () => {
    const collector = new RunMetricsCollector("model", "provider", null);
    recordCall(collector);
    expect(collector.snapshot()).toMatchObject({
      totalTokens: null,
      usageComplete: false,
      cacheComplete: false,
      contextWindow: null,
      contextInputTokens: null,
    });
    expect(
      summarizeConversation([messageWithMetrics(collector.snapshot())]),
    ).toMatchObject({
      totalTokens: null,
      tokensPerSecond: null,
      cacheHitRate: null,
      contextUsedPercent: null,
    });
  });

  it("does not invent a zero cache-hit rate when cache fields are absent", () => {
    const collector = new RunMetricsCollector("model", "provider", null);
    recordCall(collector, { input_tokens: 100, output_tokens: 20 });
    const stats = summarizeConversation([
      messageWithMetrics(collector.snapshot()),
    ]);
    expect(stats.totalTokens).toBe(120);
    expect(stats.cacheHitRate).toBeNull();
    expect(stats.contextUsedPercent).toBeNull();
  });

  it("reads choice-level usage supported by Pi's compatible adapter", () => {
    const collector = new RunMetricsCollector("model", "provider", 1000);
    collector.observe({ type: "turn_start" });
    collector.observeProviderEvent({
      choices: [
        {
          usage: {
            prompt_tokens: 100,
            completion_tokens: 20,
            prompt_tokens_details: { cached_tokens: 60 },
          },
        },
      ],
    });
    const message = assistantMessage(demoModel);
    message.usage = {
      ...message.usage,
      input: 40,
      output: 20,
      cacheRead: 60,
      totalTokens: 120,
    };
    collector.observe({ type: "message_end", message });
    expect(collector.snapshot()).toMatchObject({
      totalTokens: 120,
      usageComplete: true,
      cacheComplete: true,
    });
  });

  it("does not treat reported cache writes as reported cache reads", () => {
    const collector = new RunMetricsCollector("model", "provider", 1000);
    recordCall(collector, {
      input_tokens: 100,
      output_tokens: 20,
      cache_creation_input_tokens: 60,
    });
    expect(collector.snapshot().cacheComplete).toBe(false);
    expect(
      summarizeConversation([messageWithMetrics(collector.snapshot())])
        .cacheHitRate,
    ).toBeNull();
  });

  it("keeps explicit cache coverage after Stop and a later successful run", () => {
    const stopped = new RunMetricsCollector("model", "provider", 1000);
    recordCall(stopped, usage);
    recordCall(stopped);
    const resumed = new RunMetricsCollector("model", "provider", 1000);
    recordCall(resumed, usage);
    expect(
      summarizeConversation([
        messageWithMetrics(stopped.snapshot()),
        messageWithMetrics(resumed.snapshot()),
      ]),
    ).toMatchObject({
      cacheHitRate: 0.6,
      cacheComplete: false,
      usageComplete: false,
    });
  });

  it("marks totals partial when native history contains unrecorded calls", () => {
    const collector = new RunMetricsCollector("model", "provider", 1000);
    recordCall(collector, usage);
    expect(
      summarizeConversation([messageWithMetrics(collector.snapshot())], {
        historyComplete: false,
      }),
    ).toMatchObject({
      totalTokens: 120,
      usageComplete: false,
      stepsComplete: false,
      cacheHitRate: 0.6,
      cacheComplete: false,
    });
  });

  it("marks partial usage and hides misleading throughput after an unreported call", () => {
    const collector = new RunMetricsCollector("model", "provider", 1000);
    recordCall(collector, usage);
    recordCall(collector);
    const stats = summarizeConversation([
      messageWithMetrics(collector.snapshot()),
    ]);
    expect(stats).toMatchObject({
      totalTokens: 120,
      usageComplete: false,
      tokensPerSecond: null,
      cacheHitRate: 0.6,
      cacheComplete: false,
    });
  });

  it("recognizes explicit cache zero and preserves metrics through stored-message validation", () => {
    const collector = new RunMetricsCollector("model", "provider", 1000);
    collector.observe({ type: "turn_start" });
    collector.observeProviderEvent({
      usage: {
        prompt_tokens: 40,
        completion_tokens: 20,
        prompt_tokens_details: { cached_tokens: 0 },
      },
    });
    const message = assistantMessage(demoModel);
    message.usage = {
      ...message.usage,
      input: 40,
      output: 20,
      totalTokens: 60,
    };
    message.durationMs = 200;
    collector.observe({ type: "message_end", message });
    const stored = chatMessageSchema.parse(
      messageWithMetrics(collector.snapshot()),
    );
    expect(summarizeConversation([stored]).cacheHitRate).toBe(0);
  });

  it("handles empty and pre-metrics conversation histories", () => {
    expect(summarizeConversation([])).toMatchObject({
      rounds: 0,
      steps: 0,
      totalTokens: null,
      tokensPerSecond: null,
    });
    expect(
      summarizeConversation([
        { id: "old", role: "assistant", status: "complete", content: [] },
      ]),
    ).toMatchObject({
      stepsComplete: false,
      usageComplete: false,
      totalTokens: null,
    });
  });

  it("uses only a configured or catalog context window, never the fallback model's value", () => {
    const provider = {
      id: "custom",
      name: "Custom",
      kind: "openai-compatible" as const,
      model: "custom-model",
    };
    expect(modelContextWindow(provider)).toBeNull();
    expect(modelContextWindow({ ...provider, contextWindow: 64000 })).toBe(
      64000,
    );
    expect(
      modelContextWindow({ ...provider, model: "gpt-4.1-mini" }),
    ).toBeGreaterThan(0);
    expect(modelContextWindow()).toBeNull();
  });
});
