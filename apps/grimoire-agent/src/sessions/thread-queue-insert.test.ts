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
  let listener: (event: PiClientEvent) => void = () => {};
  vi.spyOn(PiThreadSupervisor.prototype, "getThread").mockResolvedValue({
    metadata: { id: "thread", status: "running" },
    messages: [],
  } as PiThreadSnapshot);
  vi.spyOn(PiThreadSupervisor.prototype, "subscribe").mockImplementation(
    (_id, callback) => {
      listener = callback;
      return () => {};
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
    emit: (event: Partial<PiClientEvent>) => listener(event as PiClientEvent),
  };
}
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
      followUp: ["Native queue", "/skill:fixture Original input"],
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
    release();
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
