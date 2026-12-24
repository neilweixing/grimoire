import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsManager } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-coding-agent/dist/index.js";
import { createAssistantMessageEventStream } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js";
import { assistantMessage } from "../apps/grimoire-agent/src/demo/demo";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

const requireAgent = createRequire(
  new URL("../apps/grimoire-agent/package.json", import.meta.url),
);
const { PiThreadController } = await import(
  requireAgent.resolve("@assistant-ui/react-pi")
);

let root: string;
let service: PiService;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "grimoire-recovery-"));
  mkdirSync(join(root, "workspace"));
  writeFileSync(
    join(root, "workspace", "source.txt"),
    "Native recovery fixture",
  );
  service = new PiService(new SettingsStore(join(root, "providers.json")), {
    workspace: join(root, "workspace"),
    dataDir: join(root, "data"),
    globalSkillRoot: join(root, "skills"),
    systemSkillRoot: join(root, "system-skills"),
  });
});
afterEach(async () => {
  await service.dispose();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
function configure(settings: unknown) {
  writeFileSync(
    join(root, "data", "agent", "settings.json"),
    JSON.stringify(settings),
  );
}
async function fixture(
  replies: (
    | "read"
    | "reset"
    | "fatal"
    | "done"
    | "measured"
    | "large"
    | "missing"
    | "denied"
  )[],
) {
  await service.integrations.nativeSettings.reload();
  const host = await service.supervisor();
  const {
    metadata: { id },
  } = await host.createThread();
  const runtime = (service as any).modelRuntime;
  const calls: unknown[][] = [];
  vi.spyOn(runtime, "streamSimple").mockImplementation((...args: any[]) => {
    calls.push(args);
    const [model] = args;
    const message = assistantMessage(model);
    const stream = createAssistantMessageEventStream();
    const reply = replies.shift() ?? "done";
    queueMicrotask(() => {
      stream.push({ type: "start", partial: message });
      if (reply === "reset" || reply === "fatal") {
        message.stopReason = "error";
        message.errorMessage =
          reply === "reset"
            ? "fetch failed: read ECONNRESET"
            : "400 Bad Request: invalid input";
        stream.push({ type: "error", reason: "error", error: message });
      } else {
        if (reply === "read" || reply === "missing" || reply === "denied") {
          message.stopReason = "toolUse";
          const toolCall = {
            type: "toolCall" as const,
            id: `tool-${calls.length}`,
            name: reply === "denied" ? "write" : "read",
            arguments:
              reply === "denied"
                ? { path: "denied.txt", content: "Must not be written" }
                : { path: reply === "missing" ? "missing.txt" : "source.txt" },
          };
          message.content = [toolCall];
          stream.push({
            type: "toolcall_start",
            contentIndex: 0,
            partial: message,
          });
          stream.push({
            type: "toolcall_end",
            contentIndex: 0,
            toolCall,
            partial: message,
          });
        } else message.content = [{ type: "text", text: "Finished." }];
        if (reply === "measured")
          message.usage.input = message.usage.totalTokens = 33000;
        if (reply === "large")
          message.usage = {
            ...message.usage,
            input: 120000,
            totalTokens: 120000,
          };
        stream.push({
          type: "done",
          reason: message.stopReason as "stop" | "toolUse",
          message,
        });
      }
      stream.end();
    });
    return stream;
  });
  const events: any[] = [];
  const unsubscribe = host.subscribe(id, (event) => events.push(event));
  const session = (host as any).hosts.get(id).native.records.get(id).session;
  return { host, id, calls, events, session, unsubscribe };
}
async function settled(
  host: Awaited<ReturnType<PiService["supervisor"]>>,
  id: string,
  events: any[],
) {
  await vi.waitFor(
    () => expect(events.some((e) => e.type === "agent_settled")).toBe(true),
    { timeout: 4000 },
  );
  return host.getThread(id);
}
it("inherits Pi's retry and compaction defaults and exposes no plan tool or routes", async () => {
  const { host, id, session, events, calls } = await fixture(["done"]);
  const defaults = SettingsManager.inMemory();
  expect(session.settingsManager.getRetrySettings()).toEqual(
    defaults.getRetrySettings(),
  );
  expect(session.settingsManager.getCompactionSettings(session.model)).toEqual(
    defaults.getCompactionSettings(session.model),
  );
  expect(session.getAllTools().map((t: any) => t.name)).not.toContain(
    "update_plan",
  );
  const routes = piRoutes(() => service);
  expect((await routes.request(`/threads/${id}/plan`)).status).toBe(404);
  expect(
    (await routes.request(`/threads/${id}/plan/resume`, { method: "POST" }))
      .status,
  ).toBe(404);
  await host.sendMessage(id, { content: "Complete one response" });
  const snapshot = await settled(host, id, events);
  expect(snapshot.metadata.status).toBe("idle");
  expect(session.systemPrompt).not.toContain("update_plan");
  await new Promise((resolve) => setTimeout(resolve, 650));
  expect(calls).toHaveLength(1);
});
it("recovers a transport failure using native retry without repeating the completed tool", async () => {
  configure({ retry: { baseDelayMs: 10 } });
  const { host, id, events, calls } = await fixture(["read", "reset", "done"]);
  await host.sendMessage(id, { content: "Read source and finish" });
  const snapshot = await settled(host, id, events);
  expect(events.filter((e) => e.type === "auto_retry_start")).toHaveLength(1);
  expect(events.filter((e) => e.type === "tool_execution_start")).toHaveLength(
    1,
  );
  expect(calls).toHaveLength(3);
  expect(snapshot.metadata.status).toBe("idle");
  expect(snapshot.lastError).toBeUndefined();
  expect(JSON.stringify(snapshot.messages)).toContain("Finished.");
});
it("honors Pi's configured retry budget and reports the final failure", async () => {
  configure({ retry: { baseDelayMs: 10, maxRetries: 2 } });
  const { host, id, events, calls } = await fixture([
    "reset",
    "reset",
    "reset",
  ]);
  await host.sendMessage(id, { content: "Try native recovery" });
  const snapshot = await settled(host, id, events);
  expect(calls).toHaveLength(3);
  expect(events.filter((e) => e.type === "auto_retry_start")).toHaveLength(2);
  expect(snapshot.metadata.status).toBe("failed");
  expect(snapshot.lastError).toContain("ECONNRESET");
});
it("allows Stop during native retry backoff without starting another request", async () => {
  configure({ retry: { baseDelayMs: 10000 } });
  const { host, id, events, calls } = await fixture(["reset", "done"]);
  await host.sendMessage(id, { content: "Stop the retry" });
  await vi.waitFor(() =>
    expect(events.some((e) => e.type === "auto_retry_start")).toBe(true),
  );
  expect((await host.getThread(id)).metadata.status).toBe("running");
  await host.cancelRun(id);
  const snapshot = await settled(host, id, events);
  expect(calls).toHaveLength(1);
  expect(snapshot.metadata.status).toBe("idle");
});
it("leaves non-retryable failures to Pi without adding retries", async () => {
  const { host, id, events, calls } = await fixture(["fatal"]);
  await host.sendMessage(id, { content: "Reject invalid credentials" });
  expect((await settled(host, id, events)).metadata.status).toBe("failed");
  expect(events.some((e) => e.type === "auto_retry_start")).toBe(false);
  expect(calls).toHaveLength(1);
});
it("preserves historical plan entries on reopening without reactivating them", async () => {
  const { host, id, session, events, calls } = await fixture(["done"]);
  await host.sendMessage(id, { content: "Seed the historical session" });
  await settled(host, id, events);
  events.length = 0;
  calls.length = 0;
  session.sessionManager.appendCustomEntry("grimoire:plan", {
    status: "active",
    title: "Legacy task",
    steps: [],
  });
  const file = session.sessionFile;
  const before = readFileSync(file, "utf8");
  await host.reloadThread(id);
  expect(readFileSync(file, "utf8")).toBe(before);
  await new Promise((resolve) => setTimeout(resolve, 650));
  expect(calls).toHaveLength(0);
  await host.sendMessage(id, { content: "A new request" });
  await settled(host, id, events);
  expect(calls).toHaveLength(1);
});

it("continues after a retry omission without compacting measured history", async () => {
  const { host, id, session, events, calls } = await fixture([
    "done",
    "measured",
  ]);
  await host.sendMessage(id, { content: "Initialize session" });
  await settled(host, id, events);
  events.length = 0;
  const manager = session.sessionManager;
  const measured = assistantMessage(session.model);
  measured.usage.input = measured.usage.totalTokens = 30000;
  measured.content = [
    { type: "thinking", thinking: "x".repeat(500000) },
    { type: "text", text: "Earlier answer" },
  ];
  manager.appendMessage(measured);
  const failure = assistantMessage(session.model);
  failure.stopReason = "error";
  failure.errorMessage = "Request timed out";
  manager.appendContextEdit(manager.appendMessage(failure), null);
  const aborted = assistantMessage(session.model);
  aborted.stopReason = "aborted";
  manager.appendMessage(aborted);
  await host.sendMessage(id, { content: "Continue after timeout" });
  const snapshot = await settled(host, id, events);
  expect(events.some((event) => event.type === "compaction_start")).toBe(true);
  expect(
    manager.getBranch().some((entry: any) => entry.type === "compaction"),
  ).toBe(false);
  expect(calls).toHaveLength(2);
  expect(snapshot.metadata.status).toBe("idle");
  expect(snapshot.lastError).toBeUndefined();
  expect(JSON.stringify(snapshot.messages)).toContain("Continue after timeout");
});

it("compacts explicitly without adding a chat message or removing visible history", async () => {
  configure({ compaction: { keepRecentTokens: 128 } });
  const beforeCompact = vi.fn();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.extensionFactories.push((pi) => {
    pi.on("session_before_compact", async (event) => {
      beforeCompact(event.reason);
      await gate;
      return {
        compaction: {
          summary: "Fixture session summary",
          firstKeptEntryId: event.preparation.firstKeptEntryId,
          tokensBefore: event.preparation.tokensBefore,
        },
      };
    });
  });
  const { host, id, session, events, calls } = await fixture(["done", "done"]);
  const routes = piRoutes(() => service);
  const compact = () =>
    routes.request(`/threads/${id}/compact`, { method: "POST" });
  expect((await compact()).status).toBe(422);
  const first = "Earlier context ".repeat(150);
  await host.sendMessage(id, { content: first });
  await settled(host, id, events);
  events.length = 0;
  await host.sendMessage(id, { content: "Most recent question ".repeat(50) });
  await settled(host, id, events);
  const original = await (await routes.request(`/threads/${id}`)).json();
  const count = session.sessionManager.buildSessionContext().messages.length;
  const pending = compact();
  try {
    await vi.waitFor(() =>
      expect(beforeCompact).toHaveBeenCalledWith("manual"),
    );
    expect((await compact()).status).toBe(409);
  } finally {
    release();
  }
  expect((await pending).status).toBe(204);
  expect(calls).toHaveLength(2);
  expect(session.sessionManager.buildSessionContext().messages).toContainEqual(
    expect.objectContaining({
      role: "compactionSummary",
      summary: "Fixture session summary",
    }),
  );
  expect(
    session.sessionManager.buildSessionContext().messages.length,
  ).toBeLessThan(count);
  const snapshot = await (await routes.request(`/threads/${id}`)).json();
  expect(
    snapshot.messages.filter((item: { role: string }) => item.role === "user"),
  ).toEqual(
    original.messages.filter((item: { role: string }) => item.role === "user"),
  );
});

it.each(["before", "after"])(
  "settles a reconnected controller when Stop arrives %s the summary is saved",
  async (phase) => {
    configure({ compaction: { keepRecentTokens: 128 } });
    const entered = vi.fn();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.extensionFactories.push((pi) => {
      pi.on("session_before_compact", async ({ preparation, signal }) => {
        if (phase === "before") {
          entered();
          await gate;
          if (signal.aborted) return { cancel: true };
        }
        return {
          compaction: {
            summary: "Saved summary",
            firstKeptEntryId: preparation.firstKeptEntryId,
            tokensBefore: preparation.tokensBefore,
          },
        };
      });
      pi.on("session_compact", async () => {
        entered();
        await gate;
      });
    });
    const { host, id, events } = await fixture(["done", "done"]);
    for (const content of ["Earlier ".repeat(150), "Later ".repeat(150)]) {
      events.length = 0;
      await host.sendMessage(id, { content });
      await settled(host, id, events);
    }
    const routes = piRoutes(() => service);
    const pending = routes.request(`/threads/${id}/compact`, {
      method: "POST",
    });
    const controller = new PiThreadController(host, id);
    let disconnect: (() => void) | undefined;
    try {
      await vi.waitFor(() => expect(entered).toHaveBeenCalled());
      await controller.load();
      disconnect = controller.connect();
      expect(controller.getState().runStatus).toBe("running");
      const stop = await routes.request(`/threads/${id}/compact/cancel`, {
        method: "POST",
      });
      expect(stop.status).toBe(204);
      release();
      const response = await pending;
      expect(response.status).toBe(phase === "before" ? 409 : 204);
      await vi.waitFor(() =>
        expect(controller.getState().runStatus).toBe("idle"),
      );
      expect(controller.getState().compaction.active).toBe(false);
      if (phase === "before")
        expect(await response.json()).toMatchObject({ code: "aborted" });
    } finally {
      release();
      disconnect?.();
      controller.dispose();
      await pending;
    }
  },
);

it("cancels manual compaction during credential refresh before Pi starts", async () => {
  const { id, session, events } = await fixture([]);
  const routes = piRoutes(() => service);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const refresh = vi
    .spyOn(service, "refreshCredentials")
    .mockReturnValueOnce(gate);
  const abort = vi.spyOn(session, "abort");
  const pending = routes.request(`/threads/${id}/compact`, { method: "POST" });
  try {
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    const stopped = await routes.request(`/threads/${id}/compact/cancel`, {
      method: "POST",
    });
    expect(stopped.status).toBe(204);
    // Stop releases the chat even while the shared credential refresh is blocked.
    expect((await pending).status).toBe(409);
  } finally {
    release();
  }
  expect(abort).not.toHaveBeenCalled();
  expect(events.some((event) => event.type === "compaction_start")).toBe(false);
});

it("stops only manual compaction without touching a queued message", async () => {
  configure({ compaction: { keepRecentTokens: 128 } });
  const entered = vi.fn();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.extensionFactories.push((pi) => {
    pi.on("session_before_compact", async (event) => {
      entered();
      await gate;
      if (event.signal.aborted) return { cancel: true };
      return {
        compaction: {
          summary: "Should not be appended",
          firstKeptEntryId: event.preparation.firstKeptEntryId,
          tokensBefore: event.preparation.tokensBefore,
        },
      };
    });
  });
  const { host, id, session, events, calls } = await fixture(["done", "done"]);
  const routes = piRoutes(() => service);
  await host.sendMessage(id, { content: "Earlier context ".repeat(150) });
  await settled(host, id, events);
  events.length = 0;
  await host.sendMessage(id, { content: "Most recent question ".repeat(50) });
  await settled(host, id, events);
  const before = session.sessionManager.getBranch().length;
  const pending = routes.request(`/threads/${id}/compact`, { method: "POST" });
  try {
    await vi.waitFor(() => expect(entered).toHaveBeenCalled());
    const stopped = await routes.request(`/threads/${id}/compact/cancel`, {
      method: "POST",
    });
    expect(stopped.status).toBe(204);
  } finally {
    release();
  }
  expect((await pending).status).toBe(409);
  expect(session.sessionManager.getBranch()).toHaveLength(before);
  expect(calls).toHaveLength(2);
  const after = await routes.request(`/threads/${id}/queue/clear`, {
    method: "POST",
  });
  expect(await after.json()).toEqual({ steering: [], followUp: [] });
});

it("rejects compaction while input is starting without cancelling it", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const starting = vi.fn();
  service.extensionFactories.push((pi) => {
    pi.on("before_agent_start", async () => {
      starting();
      await gate;
    });
  });
  const { host, id, events, calls } = await fixture(["done"]);
  const pending = host.sendMessage(id, { content: "Keep this request" });
  try {
    await vi.waitFor(() => expect(starting).toHaveBeenCalled());
    expect(
      (
        await piRoutes(() => service).request(`/threads/${id}/compact`, {
          method: "POST",
        })
      ).status,
    ).toBe(409);
  } finally {
    release();
  }
  await pending;
  await settled(host, id, events);
  expect(calls).toHaveLength(1);
});

async function withPendingModelSelection(
  { host, id, session }: Awaited<ReturnType<typeof fixture>>,
  action: (release: () => void) => Promise<void>,
) {
  let release!: () => void;
  const auth = new Promise<string>((resolve) => {
    release = () => resolve("fixture-auth");
  });
  const checkAuth = vi
    .spyOn((service as any).modelRuntime, "checkAuth")
    .mockReturnValueOnce(auth);
  const { provider, id: modelId } = session.model;
  const switching = host.setModel(id, { provider, modelId });
  try {
    await vi.waitFor(() => expect(checkAuth).toHaveBeenCalledWith(provider));
    await action(release);
  } finally {
    release();
    await switching;
  }
}

it("rejects manual compaction while a model selection awaits authentication", async () => {
  const chat = await fixture([]);
  await withPendingModelSelection(chat, async () => {
    const response = await piRoutes(() => service).request(
      `/threads/${chat.id}/compact`,
      { method: "POST" },
    );
    expect(response.status).toBe(409);
    expect(chat.events.some((event) => event.type === "compaction_start")).toBe(
      false,
    );
  });
});

it("cancels manual compaction while waiting for a cold session subscription", async () => {
  const { host, id } = await fixture([]);
  const entry = (host as any).hosts.get(id);
  const unsubscribed = vi.fn();
  const subscribe = vi
    .spyOn(entry.native, "subscribe")
    .mockImplementation(() => unsubscribed);
  try {
    const result = host.compactThread(
      id,
      async () => {},
      () => undefined,
    );
    await vi.waitFor(() =>
      expect(subscribe).toHaveBeenCalledWith(id, expect.any(Function)),
    );
    await host.cancelCompaction(id);
    expect(await result).toBe("cancelled");
    expect(unsubscribed).toHaveBeenCalledTimes(1);
  } finally {
    subscribe.mockRestore();
  }
});

it("reloads integrations once after a pending model selection", async () => {
  const chat = await fixture([]);
  const started = vi.fn();
  service.extensionFactories.push((pi) => {
    pi.on("session_start", () => {
      started();
    });
  });
  await withPendingModelSelection(chat, async (release) => {
    const reloads = [
      chat.host.reloadThread(chat.id),
      chat.host.reloadThread(chat.id),
    ];
    release();
    await Promise.all(reloads);
    expect(started).toHaveBeenCalledTimes(1);
  });
});

it("runs native threshold compaction without scheduling another task turn", async () => {
  configure({ compaction: { keepRecentTokens: 128 } });
  let compacted = 0;
  service.extensionFactories.push((pi) => {
    pi.on("session_before_compact", (event) => {
      compacted++;
      return {
        compaction: {
          summary: "Fixture session summary",
          firstKeptEntryId: event.preparation.firstKeptEntryId,
          tokensBefore: event.preparation.tokensBefore,
        },
      };
    });
  });
  const { host, id, session, events, calls } = await fixture(["done", "large"]);
  await host.sendMessage(id, { content: "Seed context ".repeat(1000) });
  await settled(host, id, events);
  events.length = 0;
  await host.sendMessage(id, { content: "x".repeat(4000) });
  const snapshot = await settled(host, id, events);
  expect(compacted).toBe(1);
  expect(events.some((e) => e.type === "compaction_start")).toBe(true);
  expect(
    session.sessionManager
      .getBranch()
      .some((entry: any) => entry.type === "compaction"),
  ).toBe(true);
  expect(snapshot.metadata.status).toBe("idle");
  expect(calls).toHaveLength(2);
});

it.each(["missing", "denied"] as const)(
  "lets Pi recover from a %s tool result without host interruption",
  async (failure) => {
    const { host, id, calls, events } = await fixture([
      failure,
      "read",
      "done",
    ]);
    if (failure === "denied") service.policy.setMode(id, "read-only");
    await host.sendMessage(id, {
      content: "Recover within the native tool loop",
    });
    const snapshot = await settled(host, id, events);
    expect(calls).toHaveLength(3);
    expect(
      events.filter((e) => e.type === "tool_execution_start"),
    ).toHaveLength(2);
    expect(
      events.some((e) => e.type === "tool_execution_end" && e.isError),
    ).toBe(true);
    expect(snapshot.metadata.status).toBe("idle");
    expect(JSON.stringify(snapshot.messages)).toContain("Finished.");
    expect(() => readFileSync(join(root, "workspace", "denied.txt"))).toThrow();
  },
);

it.each([
  { scenario: "exhausted retries", replies: ["reset", "reset"] as const },
  { scenario: "non-retryable error", replies: ["fatal"] as const },
])(
  "publishes the final failure to the live Pi controller after $scenario",
  async ({ replies }) => {
    configure({ retry: { baseDelayMs: 10, maxRetries: 1 } });
    const { host, id, events } = await fixture([...replies]);
    const controller = new PiThreadController(host, id);
    await controller.load();
    const disconnect = controller.connect();
    try {
      await host.sendMessage(id, {
        content: "Report the final result to the live UI",
      });
      const backend = await settled(host, id, events);
      expect(backend.metadata.status).toBe("failed");
      await vi.waitFor(() => {
        expect(controller.getState().runStatus).toBe("failed");
        expect(controller.getState().lastError).toBe(backend.lastError);
      });
    } finally {
      disconnect();
      controller.dispose();
    }
  },
);
it("keeps the live Pi controller idle after successful recovery", async () => {
  configure({ retry: { baseDelayMs: 10 } });
  const { host, id, events } = await fixture(["reset", "done"]);
  const controller = new PiThreadController(host, id);
  await controller.load();
  const disconnect = controller.connect();
  try {
    await host.sendMessage(id, { content: "Recover without a stale failure" });
    await settled(host, id, events);
    await vi.waitFor(() => {
      expect(controller.getState().runStatus).toBe("idle");
      expect(controller.getState().lastError).toBeUndefined();
    });
  } finally {
    disconnect();
    controller.dispose();
  }
});

it("publishes the final failure to clients connecting midway through retry", async () => {
  configure({ retry: { baseDelayMs: 100, maxRetries: 1 } });
  const { host, id, events, unsubscribe } = await fixture(["reset", "reset"]);
  await host.sendMessage(id, { content: "Reconnect during native recovery" });
  await vi.waitFor(() =>
    expect(events.some((event) => event.type === "auto_retry_start")).toBe(
      true,
    ),
  );
  unsubscribe();
  const controller = new PiThreadController(host, id);
  await controller.load();
  const disconnect = controller.connect();
  try {
    await vi.waitFor(() => {
      expect(controller.getState().runStatus).toBe("failed");
      expect(controller.getState().lastError).toContain("ECONNRESET");
    });
  } finally {
    disconnect();
    controller.dispose();
  }
});

it("keeps the live controller idle after Stop during retry", async () => {
  configure({ retry: { baseDelayMs: 10000 } });
  const { host, id, events, calls } = await fixture(["reset", "done"]);
  const controller = new PiThreadController(host, id);
  await controller.load();
  const disconnect = controller.connect();
  try {
    await host.sendMessage(id, {
      content: "Stop recovery without publishing an old failure",
    });
    await vi.waitFor(() =>
      expect(events.some((event) => event.type === "auto_retry_start")).toBe(
        true,
      ),
    );
    await controller.cancel();
    await settled(host, id, events);
    expect(controller.getState().runStatus).toBe("idle");
    expect(controller.getState().lastError).toBeUndefined();
    expect(calls).toHaveLength(1);
    events.length = 0;
    await host.sendMessage(id, { content: "A fresh request after Stop" });
    await settled(host, id, events);
    expect(controller.getState().runStatus).toBe("idle");
    expect(controller.getState().lastError).toBeUndefined();
    expect(calls).toHaveLength(2);
  } finally {
    disconnect();
    controller.dispose();
  }
});
