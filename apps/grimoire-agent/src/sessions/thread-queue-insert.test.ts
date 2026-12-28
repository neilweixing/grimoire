import { afterEach, expect, it, vi } from "vitest";
import { PiThreadSupervisor } from "@assistant-ui/react-pi/node";
import type { PiClientEvent, PiThreadSnapshot } from "@assistant-ui/react-pi";
import { GrimoireThreadSupervisor } from "./thread-supervisor";
import { InputSources } from "./input-sources";

const supervisors: GrimoireThreadSupervisor[] = [];
afterEach(async () => {
  for (const supervisor of supervisors.splice(0)) await supervisor.dispose();
  vi.restoreAllMocks();
});
async function fixture() {
  const listeners = new Map<string, Set<(event: PiClientEvent) => void>>();
  vi.spyOn(PiThreadSupervisor.prototype, "getThread").mockResolvedValue({
    metadata: { id: "thread", status: "running" },
    messages: [],
  } as PiThreadSnapshot);
  vi.spyOn(PiThreadSupervisor.prototype, "subscribe").mockImplementation(
    (id, callback) => {
      const current = listeners.get(id) ?? new Set();
      current.add(callback);
      listeners.set(id, current);
      return () => {
        current.delete(callback);
      };
    },
  );
  const clear = vi
    .spyOn(PiThreadSupervisor.prototype, "clearQueue")
    .mockResolvedValue({ steering: [], followUp: [] });
  const cancel = vi
    .spyOn(PiThreadSupervisor.prototype, "cancelRun")
    .mockResolvedValue();
  const send = vi
    .spyOn(PiThreadSupervisor.prototype, "sendMessage")
    .mockResolvedValue();
  const supervisor = new GrimoireThreadSupervisor(
    {},
    new InputSources(),
    "fixture",
    () => {},
  );
  supervisors.push(supervisor);
  await supervisor.sendMessage("thread", { content: "Start" });
  clear.mockResolvedValueOnce({ steering: [], followUp: ["Correction"] });
  return {
    supervisor,
    send,
    clear,
    cancel,
    emit: (event: Partial<PiClientEvent>) => {
      for (const listener of listeners.get(event.threadId ?? "thread") ?? [])
        listener(event as PiClientEvent);
    },
  };
}

it("wakes cancelled settlement waits without releasing fresh input or blocking other chats", async () => {
  const { supervisor, send, emit } = await fixture();
  emit({ type: "agent_end" });
  const waiting = supervisor.sendMessage("thread", {
    content: "Cancelled input",
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(send).toHaveBeenCalledOnce();
  await supervisor.cancelRun("thread");
  await waiting;
  const fresh = supervisor.sendMessage("thread", { content: "New input" });
  await supervisor.sendMessage("other-thread", {
    content: "Independent input",
  });
  expect(send.mock.calls.map(([, input]) => input.content)).toEqual([
    "Start",
    "Independent input",
  ]);
  emit({ type: "agent_settled" });
  await fresh;
  expect(send.mock.calls.map(([, input]) => input.content)).toEqual([
    "Start",
    "Independent input",
    "New input",
  ]);
});

it("does not wait for settlement after a cold send cancelled before startup", async () => {
  const { supervisor, send, emit } = await fixture();
  emit({ type: "agent_end", cancelledBeforeStart: true });
  await supervisor.sendMessage("thread", { content: "New request" });
  expect(send).toHaveBeenCalledTimes(2);
});

it("rechecks Stop after a settlement notification before dispatching input", async () => {
  const { supervisor, send, emit } = await fixture();
  emit({ type: "agent_end" });
  const waiting = supervisor.sendMessage("thread", {
    content: "Must not start",
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  emit({ type: "agent_settled" });
  const stopping = Promise.resolve().then(() => supervisor.cancelRun("thread"));
  await Promise.all([waiting, stopping]);
  expect(send).toHaveBeenCalledOnce();
});

it("interrupts a model-only wait before sending the queued correction", async () => {
  const { supervisor, send, cancel } = await fixture();
  expect(await supervisor.insertQueue("thread")).toEqual({
    status: "interrupted",
  });
  expect(cancel).toHaveBeenCalledOnce();
  expect(send).toHaveBeenLastCalledWith("thread", {
    content: "Correction",
    streamingBehavior: "steer",
  });
  expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(
    send.mock.invocationCallOrder[1]!,
  );
});
it("never aborts an executing tool and instead queues the correction for its completion", async () => {
  const { supervisor, send, cancel, emit } = await fixture();
  emit({ type: "tool_execution_start", toolCallId: "write" });
  expect(await supervisor.insertQueue("thread")).toEqual({ status: "queued" });
  expect(cancel).not.toHaveBeenCalled();
  expect(send).toHaveBeenLastCalledWith("thread", {
    content: "Correction",
    streamingBehavior: "steer",
  });
});
it("does not restart the run if the user stops while insertion is waiting for abort", async () => {
  const { supervisor, send, cancel } = await fixture();
  let release!: () => void;
  cancel.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const inserting = supervisor.insertQueue("thread");
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  await supervisor.clearQueue("thread");
  await supervisor.cancelRun("thread");
  release();
  expect(await inserting).toEqual({
    status: "failed",
    recovered: { steering: [], followUp: ["Correction"] },
  });
  expect(send).toHaveBeenCalledOnce();
});
it("returns retrieved input for recovery if the replacement cannot be accepted", async () => {
  const { supervisor, send } = await fixture();
  send.mockRejectedValueOnce(new Error("Preflight failed"));
  expect(await supervisor.insertQueue("thread")).toEqual({
    status: "failed",
    recovered: { steering: [], followUp: ["Correction"] },
  });
});
it("serializes concurrent insertion requests so the queue is delivered once", async () => {
  const { supervisor, send, cancel } = await fixture();
  expect(
    await Promise.all([
      supervisor.insertQueue("thread"),
      supervisor.insertQueue("thread"),
    ]),
  ).toEqual([{ status: "interrupted" }, { status: "empty" }]);
  expect(cancel).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(2);
});

it("drops sends waiting before Stop while allowing new sends and other chats", async () => {
  const { supervisor, send, cancel } = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  send.mockImplementationOnce(() => gate);
  const starting = supervisor.sendMessage("thread", { content: "Starting" });
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  const waiting = supervisor.sendMessage("thread", {
    content: "Must not run",
    streamingBehavior: "followUp",
  });
  try {
    await supervisor.clearQueue("thread");
    await supervisor.cancelRun("thread");
    expect(cancel).toHaveBeenCalledOnce();
    await supervisor.sendMessage("other-thread", { content: "Independent" });
    const fresh = supervisor.sendMessage("thread", { content: "New request" });
    release();
    await Promise.all([starting, waiting, fresh]);
    expect(send.mock.calls.map(([id, input]) => [id, input.content])).toEqual([
      ["thread", "Start"],
      ["thread", "Starting"],
      ["other-thread", "Independent"],
      ["thread", "New request"],
    ]);
  } finally {
    release();
    await Promise.allSettled([starting, waiting]);
  }
});
it("drops a send stopped before its queue action starts", async () => {
  const { supervisor, send } = await fixture();
  const waiting = supervisor.sendMessage("thread", {
    content: "Must not start",
  });
  await supervisor.cancelRun("thread");
  await waiting;
  expect(send).toHaveBeenCalledOnce();
});

it("keeps an explicitly cancelled custom run idle without hiding other errors", async () => {
  const { supervisor, emit } = await fixture();
  const events: PiClientEvent[] = [];
  const unsubscribe = supervisor.subscribe("thread", (event) =>
    events.push(event),
  );
  try {
    await supervisor.cancelRun("thread");
    emit({ type: "error", error: "Request aborted", seq: 1 });
    expect(events).toEqual([]);
    vi.mocked(PiThreadSupervisor.prototype.getThread).mockResolvedValue({
      metadata: { id: "thread", status: "failed" },
      lastError: "Request aborted",
      messages: [{ role: "assistant", stopReason: "aborted" }],
    } as PiThreadSnapshot);
    expect(await supervisor.getThread("thread")).toMatchObject({
      metadata: { status: "idle" },
      lastError: undefined,
    });
    vi.spyOn(PiThreadSupervisor.prototype, "listThreads").mockResolvedValue([
      { id: "thread", status: "failed" },
    ]);
    expect((await supervisor.listThreads())[0]?.status).toBe("idle");
    emit({ type: "error", error: "Provider unavailable", seq: 2 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ error: "Provider unavailable" });
    await supervisor.sendMessage("thread", { content: "Explicit new request" });
    emit({ type: "error", error: "Request aborted", seq: 3 });
    expect(events).toHaveLength(2);
  } finally {
    unsubscribe();
  }
});

it("recognizes a stream termination reported by an aborted custom response", async () => {
  const { supervisor, emit } = await fixture();
  const events: PiClientEvent[] = [];
  const unsubscribe = supervisor.subscribe("thread", (event) =>
    events.push(event),
  );
  const error =
    "OpenAI Responses stream ended before a terminal response event";
  const message = {
    role: "assistant",
    stopReason: "aborted",
    errorMessage: error,
  };
  try {
    await supervisor.cancelRun("thread");
    emit({ type: "message_end", message: message as never, seq: 1 });
    emit({ type: "error", error, seq: 2 });
    expect(events.map((event) => event.type)).toEqual(["message_end"]);
    vi.mocked(PiThreadSupervisor.prototype.getThread).mockResolvedValue({
      metadata: { id: "thread", status: "failed" },
      messages: [message],
      lastError: error,
    } as PiThreadSnapshot);
    expect(await supervisor.getThread("thread")).toMatchObject({
      metadata: { status: "idle" },
      lastError: undefined,
    });
  } finally {
    unsubscribe();
  }
});

it("takes back waiting sends once with native queue messages without dispatching them", async () => {
  const { supervisor, send, clear, cancel } = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  send.mockImplementationOnce(() => gate);
  const first = supervisor.sendMessage("thread", {
    content: "Earlier",
    streamingBehavior: "followUp",
  });
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  const later = supervisor.sendMessage("thread", {
    content: "/skill:fixture Original input",
    streamingBehavior: "followUp",
  });
  const urgent = supervisor.sendMessage("thread", {
    content: "Urgent",
    streamingBehavior: "steer",
  });
  try {
    clear
      .mockReset()
      .mockResolvedValue({ steering: [], followUp: ["Native queue"] });
    expect(await supervisor.clearQueue("thread")).toEqual({
      steering: ["Urgent"],
      followUp: ["Native queue", "Earlier", "/skill:fixture Original input"],
    });
    expect(cancel).not.toHaveBeenCalled();
    clear.mockResolvedValue({ steering: [], followUp: [] });
    expect(await supervisor.clearQueue("thread")).toEqual({
      steering: [],
      followUp: [],
    });
    const fresh = supervisor.sendMessage("thread", {
      content: "After edit",
      streamingBehavior: "followUp",
    });
    await Promise.all([first, later, urgent, fresh]);
    expect(send.mock.calls.map(([, input]) => input.content)).toEqual([
      "Start",
      "Earlier",
      "After edit",
    ]);
  } finally {
    release();
    await Promise.allSettled([first, later, urgent]);
  }
});

it("releases stopped host preparation before accepting fresh input", async () => {
  const { supervisor, send } = await fixture();
  let entered = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = supervisor.sendMessage(
    "thread",
    { content: "Old preparing input" },
    async () => {
      entered = true;
      await gate;
    },
  );
  let fresh: Promise<void> | undefined;
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    await supervisor.cancelRun("thread");
    fresh = supervisor.sendMessage("thread", { content: "Fresh input" });
    await vi.waitFor(
      () =>
        expect(send).toHaveBeenLastCalledWith("thread", {
          content: "Fresh input",
        }),
      { timeout: 300 },
    );
  } finally {
    release();
    await Promise.allSettled([pending, fresh]);
  }
});

it("waits for an already-started model refresh before fresh input after Stop", async () => {
  const { supervisor, send } = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const changing = vi
    .spyOn(PiThreadSupervisor.prototype, "setModel")
    .mockImplementationOnce(() => gate);
  const pending = supervisor.sendMessage(
    "thread",
    { content: "Cancelled request" },
    async (valid) => {
      await supervisor.setModel(
        "thread",
        { provider: "fixture", modelId: "model-a" },
        valid,
      );
    },
  );
  let fresh: Promise<void> | undefined;
  try {
    await vi.waitFor(() => expect(changing).toHaveBeenCalledOnce());
    await supervisor.cancelRun("thread");
    await pending;
    fresh = supervisor.sendMessage("thread", { content: "Fresh request" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(send).toHaveBeenCalledOnce();
    release();
    await fresh;
    expect(send).toHaveBeenLastCalledWith("thread", {
      content: "Fresh request",
    });
  } finally {
    release();
    await Promise.allSettled([pending, fresh]);
  }
});

it("serializes recovery per chat and returns each recovered lane only once", async () => {
  const { supervisor, send, clear } = await fixture();
  let release!: () => void;
  const gate = new Promise<{ steering: string[]; followUp: string[] }>(
    (resolve) => {
      release = () => resolve({ steering: [], followUp: ["Correction"] });
    },
  );
  clear
    .mockReset()
    .mockImplementationOnce(() => gate)
    .mockResolvedValue({ steering: [], followUp: [] });
  const first = supervisor.clearQueue("thread");
  const second = supervisor.clearQueue("thread");
  try {
    expect(clear).toHaveBeenCalledOnce();
    expect(await supervisor.clearQueue("other-thread")).toEqual({
      steering: [],
      followUp: [],
    });
    expect(clear).toHaveBeenCalledTimes(2);
    release();
    expect(await Promise.all([first, second])).toEqual([
      { steering: [], followUp: ["Correction"] },
      { steering: [], followUp: [] },
    ]);
    expect(send).toHaveBeenCalledOnce();
  } finally {
    release();
    await Promise.allSettled([first, second]);
  }
});

it("keeps host input recoverable when native queue retrieval fails", async () => {
  const { supervisor, clear } = await fixture();
  let entered = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = supervisor.sendMessage(
    "thread",
    { content: "Recover this waiting input" },
    async () => {
      entered = true;
      await gate;
    },
  );
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    clear
      .mockReset()
      .mockRejectedValueOnce(new Error("Native queue unavailable"))
      .mockResolvedValue({ steering: [], followUp: [] });
    await expect(supervisor.clearQueue("thread")).rejects.toThrow(
      "Native queue unavailable",
    );
    await pending;
    expect(await supervisor.clearQueue("thread")).toEqual({
      steering: [],
      followUp: ["Recover this waiting input"],
    });
    expect(await supervisor.clearQueue("thread")).toEqual({
      steering: [],
      followUp: [],
    });
  } finally {
    release();
    await pending;
  }
});

it("mirrors native recovery without publishing a transient error or retaining it after success", async () => {
  const { supervisor, emit } = await fixture();
  const events: PiClientEvent[] = [];
  const unsubscribe = supervisor.subscribe("thread", (event) =>
    events.push(event),
  );
  const error = "fetch failed: read ECONNRESET";
  const failed = {
    role: "assistant",
    stopReason: "error",
    errorMessage: error,
  };
  emit({ type: "message_end", message: failed as never });
  emit({ type: "agent_end", willRetry: true });
  emit({ type: "error", error });
  vi.mocked(PiThreadSupervisor.prototype.getThread).mockResolvedValue({
    metadata: { id: "thread", status: "failed" },
    messages: [failed],
    lastError: error,
  } as PiThreadSnapshot);
  expect(await supervisor.getThread("thread")).toMatchObject({
    metadata: { status: "running" },
    lastError: undefined,
  });
  expect(events.some((event) => event.type === "error")).toBe(false);
  const succeeded = { role: "assistant", stopReason: "stop", content: [] };
  emit({ type: "message_end", message: succeeded as never });
  emit({ type: "auto_retry_end", success: true });
  emit({ type: "agent_end" });
  emit({ type: "agent_settled" });
  vi.mocked(PiThreadSupervisor.prototype.getThread).mockResolvedValue({
    metadata: { id: "thread", status: "failed" },
    messages: [failed, succeeded],
    lastError: error,
  } as PiThreadSnapshot);
  expect(await supervisor.getThread("thread")).toMatchObject({
    metadata: { status: "idle" },
    lastError: undefined,
  });
  unsubscribe();
});
it("keeps Stop during a native retry idle while preserving unrelated errors", async () => {
  const { supervisor, emit } = await fixture();
  const error = "fetch failed: read ECONNRESET";
  const failed = {
    role: "assistant",
    stopReason: "error",
    errorMessage: error,
  };
  emit({ type: "message_end", message: failed as never });
  emit({ type: "agent_end", willRetry: true });
  await supervisor.cancelRun("thread");
  vi.mocked(PiThreadSupervisor.prototype.getThread).mockResolvedValue({
    metadata: { id: "thread", status: "failed" },
    messages: [failed],
    lastError: error,
  } as PiThreadSnapshot);
  expect(await supervisor.getThread("thread")).toMatchObject({
    metadata: { status: "idle" },
    lastError: undefined,
  });
  vi.mocked(PiThreadSupervisor.prototype.getThread).mockResolvedValue({
    metadata: { id: "thread", status: "failed" },
    messages: [failed],
    lastError: "Other failure",
  } as PiThreadSnapshot);
  expect((await supervisor.getThread("thread")).lastError).toBe(
    "Other failure",
  );
});

it("publishes the final native failure to every client even if one throws", async () => {
  const { supervisor, emit } = await fixture();
  const broken = supervisor.subscribe("thread", (event) => {
    if (event.type === "error") throw new Error("Broken consumer");
  });
  const events: PiClientEvent[] = [];
  const unsubscribe = supervisor.subscribe("thread", (event) =>
    events.push(event),
  );
  emit({
    type: "message_end",
    seq: 1,
    message: {
      role: "assistant",
      stopReason: "error",
      errorMessage: "Final failure",
    } as never,
  });
  emit({ type: "agent_end", seq: 2, willRetry: false });
  emit({ type: "agent_settled", seq: 3 });
  expect(events).toContainEqual({
    type: "error",
    threadId: "thread",
    seq: 3,
    error: "Final failure",
  });
  broken();
  unsubscribe();
});

it("queues sends without streamingBehavior as followUp when the thread is already running", async () => {
  const { supervisor, send, emit } = await fixture();
  emit({ type: "agent_start" });
  await supervisor.sendMessage("thread", { content: "Follow up" });
  expect(send).toHaveBeenLastCalledWith("thread", {
    content: "Follow up",
    streamingBehavior: "followUp",
  });
});
