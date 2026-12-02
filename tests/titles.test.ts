import { afterEach, expect, it, vi } from "vitest";
import * as providers from "../apps/grimoire-agent/src/providers/agent";
import { generateQueryTitle } from "../apps/grimoire-agent/src/sessions/titles";
import { loadSystemPrompt } from "../apps/grimoire-agent/src/prompts/index";
import {
  assistantMessage,
  demoModel,
} from "../apps/grimoire-agent/src/demo/demo";

afterEach(() => vi.restoreAllMocks());

it("requests no thinking for titles without changing the model's capabilities", async () => {
  const model = { ...demoModel, reasoning: true };
  const result = assistantMessage(model);
  result.content = [{ type: "text", text: '{"title":"Async 与 await"}' }];
  const streamFn = vi.fn(() => ({
    result: async () => result,
  })) as unknown as ReturnType<typeof providers.providerRuntime>["streamFn"];
  vi.spyOn(providers, "providerRuntime").mockReturnValue({ model, streamFn });

  expect(
    await generateQueryTitle(
      {
        id: "fixture",
        name: "Fixture",
        kind: "openai-compatible",
        model: "fixture",
        modelOverrides: { fixture: { thinkingLevels: ["max"] } },
      },
      "Explain async and await",
    ),
  ).toMatchObject({
    title: "Async 与 await",
    outcome: "generated",
    thinkingReturned: false,
  });

  expect(streamFn).toHaveBeenCalledWith(
    model,
    expect.anything(),
    expect.objectContaining({
      reasoning: undefined,
      maxTokens: 512,
      maxRetries: 0,
    }),
  );
  const context = vi.mocked(streamFn).mock.calls[0]![1];
  expect(
    context.messages.filter((message) => message.role === "system"),
  ).toEqual([
    expect.objectContaining({ content: loadSystemPrompt({ scene: "title" }) }),
  ]);
  expect(context.tools?.length ?? 0).toBe(0);
  expect(model.reasoning).toBe(true);
});

it.each([
  {
    content: [{ type: "text", text: "private invalid output" }],
    stopReason: "stop",
    outcome: "failed",
    reason: "invalid_output",
    thinkingReturned: false,
  },
  {
    content: [
      { type: "thinking", thinking: "private reasoning" },
      { type: "text", text: '{"title":"Valid title"}' },
    ],
    stopReason: "stop",
    outcome: "generated",
    reason: undefined,
    thinkingReturned: true,
  },
  {
    content: [],
    stopReason: "error",
    errorMessage: "private upstream error",
    outcome: "failed",
    reason: "request_failed",
    thinkingReturned: false,
  },
  {
    content: [],
    stopReason: "error",
    errorMessage: "Request timed out",
    outcome: "failed",
    reason: "timeout",
    thinkingReturned: false,
  },
])(
  "records safe diagnostics for $outcome/$reason",
  async ({
    content,
    stopReason,
    errorMessage,
    outcome,
    reason,
    thinkingReturned,
  }) => {
    const response = {
      ...assistantMessage(demoModel),
      content,
      stopReason,
      errorMessage,
    };
    const streamFn = vi.fn(() => ({
      result: async () => response,
    })) as unknown as ReturnType<typeof providers.providerRuntime>["streamFn"];
    vi.spyOn(providers, "providerRuntime").mockReturnValue({
      model: demoModel,
      streamFn,
    });
    const result = await generateQueryTitle(
      {
        id: "fixture",
        name: "Fixture",
        kind: "openai-compatible",
        model: "fixture",
      },
      "Explain async",
    );
    expect(result).toMatchObject({
      outcome,
      thinkingReturned,
      durationMs: expect.any(Number),
    });
    expect(result.reason).toBe(reason);
    expect(JSON.stringify(result)).not.toContain("private");
  },
);
