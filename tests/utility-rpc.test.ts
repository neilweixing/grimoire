import { expect, it, vi } from "vitest";
import { UtilityRpcClient } from "../apps/grimoire-agent/src/shared/utility-rpc";
import {
  mainToUtilityMessageSchema,
  utilityToMainMessageSchema,
} from "../packages/grimoire-core/src/desktop";

function createPort() {
  const listeners: Array<(event: { data: any }) => void> = [];
  const posted: any[] = [];
  return {
    posted,
    port: {
      postMessage: (message: unknown) => posted.push(message),
      on: (_event: "message", listener: (event: { data: any }) => void) =>
        listeners.push(listener),
    },
    reply(message: unknown) {
      for (const listener of listeners) listener({ data: message });
    },
  };
}

it("correlates typed responses and rejects server errors", async () => {
  const { port, posted, reply } = createPort();
  const client = new UtilityRpcClient(port);
  const pending = client.request<string | null>(
    "select-folder",
    { type: "select-folder", initialPath: "/tmp" },
    { timeoutMs: 1_000 },
  );
  expect(posted).toEqual([
    { type: "select-folder", id: 1, initialPath: "/tmp" },
  ]);
  reply({ type: "folder-result", id: 1, path: "/tmp/project" });
  await expect(pending).resolves.toBe("/tmp/project");
  const failing = client.request(
    "preferences-change",
    { type: "preferences-change", preferences: {} },
    { timeoutMs: 1_000 },
  );
  reply({ type: "preferences-result", id: 2, error: "Invalid preferences" });
  await expect(failing).rejects.toThrow("Invalid preferences");
});

it("cancels browser requests on abort and rejects pending work on shutdown", async () => {
  const { port, posted, reply } = createPort();
  const client = new UtilityRpcClient(port);
  const controller = new AbortController();
  const cancelled = client.request(
    "browser-request",
    { type: "browser-request", request: { tool: "browser_snapshot" } },
    { timeoutMs: 5_000, signal: controller.signal },
  );
  controller.abort();
  await expect(cancelled).rejects.toThrow("Request cancelled.");
  expect(posted.at(-1)).toEqual({ type: "browser-cancel", id: 1 });
  const pending = client.request(
    "browser-data-clear",
    { type: "browser-data-clear", context: { workspace: "/tmp" } },
    { timeoutMs: 5_000 },
  );
  reply({ type: "shutdown" });
  await expect(pending).rejects.toThrow("shutting down");
});

it("validates declared utility and main message shapes", () => {
  expect(
    utilityToMainMessageSchema.safeParse({ type: "ready", url: "http://x" })
      .success,
  ).toBe(true);
  expect(
    mainToUtilityMessageSchema.safeParse({
      type: "folder-result",
      id: 1,
      path: null,
    }).success,
  ).toBe(true);
  expect(
    utilityToMainMessageSchema.safeParse({ type: "unknown" }).success,
  ).toBe(false);
});

it("treats a zero timeout as waiting indefinitely", async () => {
  vi.useFakeTimers();
  try {
    const { port, reply } = createPort();
    const client = new UtilityRpcClient(port);
    let settled = false;
    const pending = client
      .request<string | null>(
        "select-folder",
        { type: "select-folder" },
        { timeoutMs: 0 },
      )
      .then((value) => {
        settled = true;
        return value;
      });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
    reply({ type: "folder-result", id: 1, path: "/picked" });
    await expect(pending).resolves.toBe("/picked");
  } finally {
    vi.useRealTimers();
  }
});

it("notifies subscribers of shutdown before rejecting pending work", async () => {
  const { port, reply } = createPort();
  const client = new UtilityRpcClient(port);
  const listener = vi.fn();
  client.subscribe(listener);
  reply({ type: "shutdown" });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledWith({ type: "shutdown" });
});

it("forwards subscriber events once", async () => {
  const { port, reply } = createPort();
  const client = new UtilityRpcClient(port);
  const listener = vi.fn();
  client.subscribe(listener);
  reply({ type: "smoke-sandbox", path: "/tmp" });
  expect(listener).toHaveBeenCalledTimes(1);
  reply({ type: "folder-result", id: 9, path: null });
  expect(listener).toHaveBeenCalledTimes(2);
});
