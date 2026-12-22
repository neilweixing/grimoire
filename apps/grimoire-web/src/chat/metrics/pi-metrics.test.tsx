// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePiMetrics } from "./pi-metrics";

const fixture = vi.hoisted(() => ({
  api: vi.fn(),
  workspace: "one",
  extras: {
    metadata: { id: "chat", config: { provider: "p", modelId: "m" } },
    status: "running",
    state: {
      messages: [] as { role: string }[],
      streamingMessageIndex: undefined as number | undefined,
      compaction: { active: false },
    },
    contextUsage: { contextWindow: 1000, percent: 34.5 as number | null },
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

const response = {
  totalTokens: 120,
  latestCacheHitRate: 0,
  contextUsedPercent: 34.5,
  model: { providerId: "p", modelId: "m", contextWindow: 1000 },
};
let root: Root | undefined;
let latest: ReturnType<typeof usePiMetrics>;
function Fixture() {
  latest = usePiMetrics();
  return null;
}
const advance = (ms = 75) => act(async () => vi.advanceTimersByTimeAsync(ms));
const render = async (flush = true) => {
  root ??= createRoot(document.createElement("div"));
  await act(async () => root!.render(<Fixture />));
  if (flush) await advance();
};
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  fixture.workspace = "one";
  fixture.extras.state = {
    messages: [],
    streamingMessageIndex: undefined,
    compaction: { active: false },
  };
  fixture.extras.contextUsage = { contextWindow: 1000, percent: 34.5 };
  fixture.api.mockReset();
  vi.useRealTimers();
});

it("keeps explicit zero cache hit and hides context for unknown capacity or usage", async () => {
  fixture.api.mockResolvedValueOnce(response);
  await render();
  expect(latest).toEqual({
    totalTokens: 120,
    latestCacheHitRate: 0,
    contextUsedPercent: 34.5,
  });
  fixture.extras.state.compaction.active = true;
  fixture.api.mockResolvedValueOnce({ ...response, contextUsedPercent: null });
  await render();
  expect(latest.contextUsedPercent).toBeNull();
});

it("refreshes context while waiting on a tool and coalesces tool results and compaction", async () => {
  fixture.api.mockResolvedValue(response);
  await render();
  const { state } = fixture.extras;
  state.messages = [{ role: "assistant" }];
  state.streamingMessageIndex = 0;
  await render();
  expect(fixture.api).toHaveBeenCalledTimes(1);
  state.streamingMessageIndex = undefined;
  fixture.api.mockResolvedValueOnce({
    ...response,
    totalTokens: 200,
    contextUsedPercent: 48,
  });
  await render();
  expect(latest.contextUsedPercent).toBe(48);
  expect(fixture.extras.contextUsage.percent).toBe(34.5);

  state.messages.push({ role: "toolResult" });
  await render(false);
  state.messages.push({ role: "toolResult" });
  await render(false);
  state.compaction.active = true;
  await render(false);
  state.compaction.active = false;
  await render();
  expect(fixture.api).toHaveBeenCalledTimes(3);
});

it("keeps last successful metrics and retries without another transcript update", async () => {
  fixture.api.mockResolvedValueOnce(response);
  await render();
  fixture.api.mockRejectedValueOnce(new Error("offline"));
  fixture.api.mockResolvedValueOnce({ ...response, totalTokens: 240 });
  fixture.extras.state.messages.push({ role: "assistant" });
  await render();
  expect(latest.totalTokens).toBe(120);
  await advance(500);
  expect(latest.totalTokens).toBe(240);
});

it("drops delayed responses from the previous workspace", async () => {
  let resolve!: (value: unknown) => void;
  fixture.api.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await render();
  fixture.workspace = "two";
  fixture.api.mockResolvedValueOnce({ ...response, totalTokens: 240 });
  await render();
  await act(async () => resolve(response));
  expect(latest.totalTokens).toBe(240);
});

it("lets an in-flight request finish and follows up once after tool results", async () => {
  let resolve!: (value: unknown) => void;
  fixture.api.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await render();
  const signal: AbortSignal = fixture.api.mock.calls[0]![2].signal;
  for (let i = 0; i < 3; i++) {
    fixture.extras.state.messages.push({ role: "toolResult" });
    await render();
  }
  expect(fixture.api).toHaveBeenCalledTimes(1);
  expect(signal.aborted).toBe(false);
  fixture.api.mockResolvedValueOnce({ ...response, totalTokens: 240 });
  await act(async () => resolve(response));
  expect(latest.totalTokens).toBe(120);
  await advance();
  expect(fixture.api).toHaveBeenCalledTimes(2);
  expect(latest.totalTokens).toBe(240);
});

it.each(["online", "focus"])(
  "refreshes on %s after exhausting retries",
  async (event) => {
    fixture.api.mockRejectedValue(new Error("offline"));
    await render();
    await advance(500);
    await advance(1500);
    await advance(10_000);
    expect(fixture.api).toHaveBeenCalledTimes(3);
    fixture.api.mockResolvedValueOnce(response);
    await act(async () => window.dispatchEvent(new Event(event)));
    await advance();
    expect(fixture.api).toHaveBeenCalledTimes(4);
    expect(latest.totalTokens).toBe(120);
  },
);
