// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { usePiMetrics } from "./pi-metrics";
import type { RunMetrics } from "@grimoire/core";

const fixture = vi.hoisted(() => ({
  api: vi.fn(),
  workspace: "one",
  extras: {
    metadata: {
      id: "chat",
      config: { provider: "provider", modelId: "model-a" },
    },
    status: "idle",
    state: { messages: [] as { role: string }[] },
  },
}));
vi.mock("@assistant-ui/react-pi", () => ({
  usePiRuntimeExtras: () => fixture.extras,
}));
vi.mock("../../workspaces/context", () => ({
  useWorkspace: () => ({ id: fixture.workspace }),
}));
vi.mock("../../workspaces/api", () => ({ workspaceApi: fixture.api }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let latest: ReturnType<typeof usePiMetrics>;
function Fixture() {
  latest = usePiMetrics();
  return null;
}
const run: RunMetrics = {
  model: "model-a",
  providerId: "provider",
  modelCalls: 1,
  completedCalls: 1,
  toolCalls: 1,
  totalTokens: 120,
  inputTokens: 40,
  outputTokens: 20,
  cacheReadTokens: 60,
  cacheWriteTokens: 0,
  usageComplete: true,
  cacheComplete: true,
  modelDurationMs: 200,
  durationMs: 200,
  contextWindow: 1000,
  contextInputTokens: 100,
};
const response = (
  runs = [run],
  modelId = "model-a",
  contextWindow: number | null = 1000,
) => ({
  runs,
  model: { providerId: "provider", modelId, contextWindow },
});
async function render() {
  root ??= createRoot(document.createElement("div"));
  await act(async () => root!.render(<Fixture />));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  fixture.workspace = "one";
  fixture.extras.metadata = {
    id: "chat",
    config: { provider: "provider", modelId: "model-a" },
  };
  fixture.extras.status = "idle";
  fixture.extras.state.messages = [];
  fixture.api.mockReset();
  vi.useRealTimers();
});

it.each([
  { name: "automatic continuation", users: 1, runs: [run, run], assistants: 2 },
  {
    name: "queued messages in one run",
    users: 2,
    runs: [{ ...run, modelCalls: 2, completedCalls: 2 }],
    assistants: 2,
  },
])(
  "counts complete $name without equating runs and user submissions",
  async ({ users, runs, assistants }) => {
    fixture.extras.state.messages = [
      ...Array.from({ length: users }, () => ({ role: "user" })),
      ...Array.from({ length: assistants }, () => ({ role: "assistant" })),
    ];
    fixture.api.mockResolvedValue(response(runs));
    await render();
    expect(latest.rounds).toBe(users);
    expect(latest.stepsComplete).toBe(true);
    expect(latest.usageComplete).toBe(true);
  },
);

it("marks native history without metrics as partial", async () => {
  fixture.extras.state.messages = [
    { role: "user" },
    { role: "assistant" },
    { role: "assistant" },
  ];
  fixture.api.mockResolvedValue(response());
  await render();
  expect(latest).toMatchObject({
    totalTokens: 120,
    usageComplete: false,
    stepsComplete: false,
    cacheComplete: false,
  });
});

it("serializes polling and drops responses after switching chats or workspaces", async () => {
  vi.useFakeTimers();
  const pending: Array<(value: unknown) => void> = [];
  fixture.api.mockImplementation(
    () => new Promise((resolve) => pending.push(resolve)),
  );
  fixture.extras.status = "running";
  await render();
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(pending).toHaveLength(1);
  fixture.workspace = "two";
  await render();
  expect(latest.totalTokens).toBeNull();
  await act(async () => pending[1]!(response([{ ...run, totalTokens: 240 }])));
  await act(async () => pending[0]!(response()));
  expect(latest.totalTokens).toBe(240);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(pending).toHaveLength(3);
  fixture.extras.metadata = { ...fixture.extras.metadata, id: "another-chat" };
  await render();
  await act(async () => pending[2]!(response()));
  expect(latest.totalTokens).toBeNull();
});

it("clears the previous model context immediately and refreshes an idle model change", async () => {
  fixture.extras.state.messages = [{ role: "assistant" }];
  fixture.api.mockResolvedValueOnce(response());
  await render();
  expect(latest.contextUsedPercent).toBe(10);
  let resolve!: (value: unknown) => void;
  fixture.api.mockImplementationOnce(
    () =>
      new Promise((value) => {
        resolve = value;
      }),
  );
  fixture.extras.metadata.config.modelId = "model-b";
  await render();
  expect(latest.contextUsedPercent).toBeNull();
  await act(async () => resolve(response([run], "model-b", 2000)));
  expect(latest.contextUsedPercent).toBeNull();
  expect(latest.contextWindow).toBe(2000);
  expect(fixture.api).toHaveBeenCalledTimes(2);
});

it("keeps lower-bound totals after a failed refresh without presenting old context or speed as current", async () => {
  vi.useFakeTimers();
  fixture.extras.status = "running";
  fixture.extras.state.messages = [{ role: "assistant" }];
  fixture.api
    .mockResolvedValueOnce(response())
    .mockRejectedValueOnce(new Error("offline"));
  await render();
  expect(latest.usageComplete).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(latest).toMatchObject({
    totalTokens: 120,
    usageComplete: false,
    cacheComplete: false,
    tokensPerSecond: null,
    contextUsedPercent: null,
  });
});
