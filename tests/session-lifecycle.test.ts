import { createServer, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { PiClient } from "@assistant-ui/react-pi";
import { registerSessionResourceCleanup } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-ai/dist/session-resources.js";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";

const require = createRequire(
  new URL("../apps/grimoire-web/package.json", import.meta.url),
);
const { PiThreadController } = await import(
  require.resolve("@assistant-ui/react-pi")
);

let root: string;
let service: PiService;
let settings: SettingsStore;
let server: ReturnType<typeof createServer>;
let requests: { task: string; body: any }[];
let rounds: Map<string, number>;
let ids: Map<string, string>;
let complete: Set<string>;
let gate: ((task: string, round: number) => Promise<void>) | undefined;
let release: (() => void) | undefined;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function send(
  response: ServerResponse,
  model: string,
  delta: unknown,
  tool: boolean,
) {
  if (response.destroyed) return;
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const base = {
    id: "session-fixture",
    object: "chat.completion.chunk",
    created: 1,
    model,
  };
  for (const value of [
    {
      ...base,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", ...(delta as object) },
          finish_reason: null,
        },
      ],
    },
    {
      ...base,
      choices: [
        { index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" },
      ],
    },
  ])
    response.write(`data: ${JSON.stringify(value)}\n\n`);
  response.end("data: [DONE]\n\n");
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "grimoire-session-lifecycle-"));
  mkdirSync(join(root, "workspace"));
  writeFileSync(join(root, "workspace", "source.txt"), "Fixture source");
  requests = [];
  rounds = new Map();
  ids = new Map();
  complete = new Set();
  gate = undefined;
  server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    const task = JSON.stringify(body.messages).includes("BETA")
      ? "BETA"
      : "ALPHA";
    const round = (rounds.get(task) ?? 0) + 1;
    rounds.set(task, round);
    requests.push({ task, body });
    await gate?.(task, round);
    const needsTool =
      round === 1 ||
      (complete.has(task) && body.messages.at(-1)?.role !== "tool");
    if (needsTool)
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: `read_${round}`,
              type: "function",
              function: {
                name: "read",
                arguments: JSON.stringify({ path: "source.txt" }),
              },
            },
          ],
        },
        true,
      );
    else send(response, body.model, { content: "Work checkpoint." }, false);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  settings = new SettingsStore(join(root, "providers.json"));
  settings.save(
    {
      name: "Session fixture",
      kind: "openai-compatible",
      apiKey: "fixture-only",
      model: "model-a",
      models: ["model-a", "model-b"],
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    },
    "fixture",
  );
  settings.activate("fixture");
  service = makeService();
});
const makeService = () =>
  new PiService(settings, {
    dataDir: join(root, "data"),
    workspace: join(root, "workspace"),
    systemSkillRoot: join(root, "system-skills"),
    globalSkillRoot: join(root, "empty-skills"),
  });
afterEach(async () => {
  release?.();
  release = undefined;
  await service.dispose();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});
async function start(task = "ALPHA") {
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  ids.set(task, metadata.id);
  await host.sendMessage(metadata.id, {
    content: `${task}: execute a long task.`,
  });
  await vi.waitFor(async () =>
    expect((await host.getThread(metadata.id)).metadata.status).toBe("idle"),
  );
  return metadata.id;
}

it.each([false, true])(
  "recovers and releases queued input still in a native input hook (throws: %s)",
  async (throws) => {
    let entered = false;
    let returned = false;
    let releaseInput!: () => void;
    let releaseModel!: () => void;
    const inputGate = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    const modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    release = () => {
      releaseInput();
      releaseModel();
    };
    service.extensionFactories.push((pi) => {
      pi.on("input", async (event) => {
        if (!event.text.includes("slow queued")) return;
        entered = true;
        await inputGate;
        returned = true;
        if (throws) throw new Error("Late cancelled input failure");
      });
    });
    gate = async (_task, round) => {
      if (round === 2) await modelGate;
    };
    const host = await service.supervisor();
    const {
      metadata: { id },
    } = await host.createThread();
    ids.set("ALPHA", id);
    await host.sendMessage(id, { content: "ALPHA: original task" });
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    await host.sendMessage(id, {
      content: "ALPHA: first queued",
      streamingBehavior: "followUp",
    });
    const pending = host.sendMessage(id, {
      content: "ALPHA: slow queued",
      streamingBehavior: "followUp",
    });
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      expect((await host.clearQueue(id)).followUp).toEqual([
        "ALPHA: first queued",
        "ALPHA: slow queued",
      ]);
      await pending;
      await host.sendMessage(id, {
        content: "ALPHA: fresh queued",
        streamingBehavior: "followUp",
      });
      expect(returned).toBe(false);
      expect((await host.getThread(id)).metadata.status).toBe("running");
      expect(
        (await host.getThread(id)).metadata.queuedMessages?.map(
          (entry) => entry.content,
        ),
      ).toEqual(["ALPHA: fresh queued"]);
      releaseInput();
      await vi.waitFor(() => expect(returned).toBe(true));
      await delay(100);
      expect(
        (await host.getThread(id)).metadata.queuedMessages?.map(
          (entry) => entry.content,
        ),
      ).toEqual(["ALPHA: fresh queued"]);
      expect(requests).toHaveLength(2);
      expect((await host.clearQueue(id)).followUp).toEqual([
        "ALPHA: fresh queued",
      ]);
    } finally {
      release?.();
      await pending;
      await host.cancelRun(id);
    }
  },
);

it("isolates provider resources from a retired session's late disposal", async () => {
  let releaseInput!: () => void;
  let releaseFresh!: () => void;
  let entered = false;
  let returned = false;
  const inputGate = new Promise<void>((resolve) => {
    releaseInput = resolve;
  });
  const modelGate = new Promise<void>((resolve) => {
    releaseFresh = resolve;
  });
  release = () => {
    releaseInput();
    releaseFresh();
  };
  service.extensionFactories.push((pi) => {
    pi.on("input", async (event) => {
      if (!event.text.includes("old pending input")) return;
      entered = true;
      await inputGate;
      returned = true;
    });
  });
  const host = await service.supervisor();
  const {
    metadata: { id },
  } = await host.createThread();
  ids.set("ALPHA", id);
  const runtime = (service as any).modelRuntime;
  const stream = runtime.streamSimple.bind(runtime);
  const resourceIds: string[] = [];
  const streaming = vi
    .spyOn(runtime, "streamSimple")
    .mockImplementation((...args: any[]) => {
      resourceIds.push(args[2]?.sessionId);
      return stream(...args);
    });
  const cleaned: string[] = [];
  const unregister = registerSessionResourceCleanup((sessionId) => {
    if (sessionId) cleaned.push(sessionId);
  });
  let pending: Promise<void> | undefined;
  try {
    await host.sendMessage(id, { content: "ALPHA: seed resources" });
    await vi.waitFor(() => expect(resourceIds.length).toBeGreaterThan(1));
    await host.cancelRun(id);
    const oldResourceId = resourceIds[0]!;
    pending = host.sendMessage(id, { content: "ALPHA: old pending input" });
    await vi.waitFor(() => expect(entered).toBe(true));
    await host.cancelRun(id);
    await pending;
    gate = async () => modelGate;
    await host.sendMessage(id, { content: "ALPHA: fresh running input" });
    await vi.waitFor(() => expect(resourceIds.length).toBeGreaterThan(2));
    const freshResourceId = resourceIds.at(-1)!;
    expect((await host.getThread(id)).metadata.status).toBe("running");
    cleaned.length = 0;
    releaseInput();
    await vi.waitFor(() => expect(returned).toBe(true));
    await vi.waitFor(() => expect(cleaned).toContain(id));
    expect(cleaned).toContain(oldResourceId);
    expect(cleaned).not.toContain(freshResourceId);
    expect(freshResourceId).not.toBe(oldResourceId);
    await host.cancelRun(id);
    await service.dispose();
    expect(cleaned).toContain(freshResourceId);
  } finally {
    unregister();
    streaming.mockRestore();
    release?.();
    await pending;
  }
});

it.each(["messages"] as const)(
  "cancels %s requests waiting for integration preparation before dispatch",
  async (action) => {
    let starts = 0;
    let replacing = false;
    const replacement = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.extensionFactories.unshift((pi) => {
      pi.on("session_start", async () => {
        if (++starts === 2) {
          replacing = true;
          await replacement;
        }
      });
    });
    const id = await start();
    const host = await service.supervisor();
    await host.cancelRun(id);
    const skill = join(
      root,
      "workspace",
      ".agents",
      "skills",
      "reload-fixture",
    );
    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      "---\nname: reload-fixture\ndescription: Integration reload fixture\n---\nFixture instructions.\n",
    );
    const routes = piRoutes(() => service);
    const request = () =>
      routes.request(`/threads/${id}/${action}`, {
        method: "POST",
        ...(action === "messages"
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                input: { content: "ALPHA: continue the task" },
              }),
            }
          : {}),
      });
    const pending = request();
    try {
      await vi.waitFor(() => expect(replacing).toBe(true), { timeout: 3000 });
      expect(
        (await routes.request(`/threads/${id}/cancel`, { method: "POST" }))
          .status,
      ).toBe(204);
      release?.();
      expect((await pending).status).toBe(204);
      await delay(800);
      expect(requests).toHaveLength(2);
      expect((await host.getThread(id)).metadata.status).toBe("idle");
      complete.add("ALPHA");
      expect((await request()).status).toBe(204);
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
    } finally {
      release?.();
      await pending;
    }
  },
);

it("drops queued insertion when Stop wins before its queue action starts", async () => {
  let releaseHttp!: () => void;
  let releasePrepare!: () => void;
  const httpGate = new Promise<void>((resolve) => {
    releaseHttp = resolve;
  });
  const prepareGate = new Promise<void>((resolve) => {
    releasePrepare = resolve;
  });
  gate = async (_task, round) => {
    if (round === 2) await httpGate;
  };
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  const id = metadata.id;
  ids.set("ALPHA", id);
  let preparing: Promise<void> | undefined;
  let inserting: ReturnType<typeof host.insertQueue> | undefined;
  try {
    await host.sendMessage(id, { content: "ALPHA: execute a long task" });
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    await host.sendMessage(id, {
      content: "ALPHA: queued correction",
      streamingBehavior: "followUp",
    });
    await host.cancelRun(id);
    releaseHttp();
    gate = undefined;
    expect((await host.getThread(id)).metadata.queuedMessages).toHaveLength(1);
    let entered = false;
    preparing = host.sendMessage(
      id,
      { content: "ALPHA: waiting preparation" },
      async () => {
        entered = true;
        await prepareGate;
      },
    );
    await vi.waitFor(() => expect(entered).toBe(true));
    inserting = host.insertQueue(id);
    await host.cancelRun(id);
    releasePrepare();
    await Promise.all([preparing, inserting]);
    await delay(800);
    expect(requests).toHaveLength(2);
    // Cancellation must not consume the retained native queue.
    expect((await host.getThread(id)).metadata.queuedMessages).toHaveLength(1);
  } finally {
    releaseHttp();
    releasePrepare();
    await Promise.allSettled([preparing, inserting]);
  }
});

it.each(["stop", "takeBack", "continue"] as const)(
  "keeps input out of Pi's deferred settlement queue (%s)",
  async (action) => {
    let entered = false;
    const settledGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.extensionFactories.push((pi) => {
      pi.on("agent_settled", async () => {
        if (entered) return;
        entered = true;
        await settledGate;
      });
    });
    const host = await service.supervisor();
    const { metadata } = await host.createThread();
    const id = metadata.id;
    ids.set("ALPHA", id);
    const routes = piRoutes(() => service);
    let pending: Promise<Response> | undefined;
    const sending = vi.spyOn(host, "sendMessage");
    try {
      await host.sendMessage(id, { content: "ALPHA: execute a long task" });
      await vi.waitFor(() => expect(entered).toBe(true));
      pending = routes.request(`/threads/${id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          input: {
            content: "ALPHA: queued correction",
            streamingBehavior: "followUp",
          },
        }),
      });
      await vi.waitFor(() => expect(sending).toHaveBeenCalledTimes(2));
      await delay(100);
      if (action === "takeBack") {
        expect(await host.clearQueue(id)).toEqual({
          steering: [],
          followUp: ["ALPHA: queued correction"],
        });
      }
      if (action === "continue") {
        complete.add("ALPHA");
        release?.();
        expect((await pending).status).toBe(204);
        await vi.waitFor(async () =>
          expect((await host.getThread(id)).metadata.status).toBe("idle"),
        );
        expect(requests).toHaveLength(4);
      } else {
        await host.cancelRun(id);
        // Stop wakes the cancelled send even while the extension remains blocked.
        expect((await pending).status).toBe(204);
        release?.();
        await delay(800);
        expect(requests).toHaveLength(2);
        expect(
          JSON.stringify((await host.getThread(id)).messages),
        ).not.toContain("queued correction");
      }
    } finally {
      release?.();
      await pending;
      sending.mockRestore();
    }
  },
);

it("revokes waiting requests when a chat is archived during integration reload", async () => {
  let starts = 0;
  let replacing = false;
  const replacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.extensionFactories.unshift((pi) => {
    pi.on("session_start", async () => {
      if (++starts === 2) {
        replacing = true;
        await replacement;
      }
    });
  });
  const id = await start();
  const host = await service.supervisor();
  await host.cancelRun(id);
  const skill = join(root, "workspace", ".agents", "skills", "archive-fixture");
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, "SKILL.md"),
    "---\nname: archive-fixture\ndescription: Archive fixture\n---\nFixture instructions.\n",
  );
  const routes = piRoutes(() => service);
  const pending = routes.request(`/threads/${id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input: { content: "ALPHA: explicit request" } }),
  });
  try {
    await vi.waitFor(() => expect(replacing).toBe(true));
    expect(
      (await routes.request(`/threads/${id}/archive`, { method: "POST" }))
        .status,
    ).toBe(204);
    release?.();
    expect((await pending).status).toBe(204);
    await host.sendMessage(id, { content: "ALPHA: must stay archived" });
    await delay(800);
    expect(requests).toHaveLength(2);
    expect((await host.getThread(id)).metadata.archived).toBe(true);
    await host.unarchiveThread(id);
    complete.add("ALPHA");
    expect(
      (
        await routes.request(`/threads/${id}/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            input: { content: "ALPHA: explicit request" },
          }),
        })
      ).status,
    ).toBe(204);
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
  } finally {
    release?.();
    await pending;
  }
});

it("retries API input after a transient native reload failure without stale bindings", async () => {
  const id = await start();
  const host = await service.supervisor();
  await host.cancelRun(id);
  const events: string[] = [];
  const unsubscribe = host.subscribe(id, (event) => events.push(event.type));
  const selecting = vi
    .spyOn((service as any).skills, "selectSkills")
    .mockImplementationOnce(() => {
      throw new Error("Transient skill reload failure");
    });
  try {
    await expect(host.reloadThread(id)).rejects.toThrow(
      "Transient skill reload failure",
    );
  } finally {
    selecting.mockRestore();
  }
  events.length = 0;
  expect(service.integrationBusy()).toBe(false);
  await expect(service.integrationSnapshot()).resolves.toBeDefined();
  complete.add("ALPHA");
  const response = await piRoutes(() => service).request(
    `/threads/${id}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        input: { content: "ALPHA: retry after reload failure" },
      }),
    },
  );
  expect(response.status).toBe(204);
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).toBe("idle"),
  );
  expect(events).toContain("agent_start");
  unsubscribe();
});

it.each([false, true])(
  "releases stopped preflight before a fresh request and ignores its late result (throws: %s)",
  async (throws) => {
    let entered = false;
    let returned = false;
    const oldInput = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.extensionFactories.push((pi) => {
      pi.on("input", async (event) => {
        if (!event.text.includes("cancelled preflight")) return;
        entered = true;
        await oldInput;
        returned = true;
        if (throws) throw new Error("Late cancelled input failure");
      });
    });
    const host = await service.supervisor();
    const { metadata } = await host.createThread();
    const id = metadata.id;
    ids.set("ALPHA", id);
    const events: any[] = [];
    const unsubscribe = host.subscribe(id, (event) => events.push(event));
    const pending = host.sendMessage(id, {
      content: "ALPHA: cancelled preflight",
    });
    let fresh: Promise<Response> | undefined;
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      await host.cancelRun(id);
      complete.add("ALPHA");
      fresh = piRoutes(() => service).request(`/threads/${id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          input: { content: "ALPHA: explicit fresh request" },
        }),
      });
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      expect(returned).toBe(false);
      expect((await fresh).status).toBe(204);
      await pending;
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      const count = requests.length;
      release?.();
      await vi.waitFor(() => expect(returned).toBe(true));
      await delay(800);
      expect(requests).toHaveLength(count);
      const snapshot = await host.getThread(id);
      expect(snapshot.metadata.status).toBe("idle");
      expect(snapshot.lastError).toBeUndefined();
      expect(JSON.stringify(snapshot.messages)).not.toContain(
        "cancelled preflight",
      );
      expect(events.filter((event) => event.type === "error")).toEqual([]);
    } finally {
      release?.();
      await Promise.allSettled([pending, fresh]);
      unsubscribe();
    }
  },
);

it("does not start input whose asynchronous preflight was cancelled", async () => {
  let entered = false;
  const preflight = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.extensionFactories.push((pi) => {
    pi.on("input", async () => {
      entered = true;
      await preflight;
    });
  });
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  ids.set("ALPHA", metadata.id);
  const pending = host.sendMessage(metadata.id, {
    content: "ALPHA: cancelled input",
  });
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    await host.cancelRun(metadata.id);
    release?.();
    await pending;
    await delay(800);
    expect(requests).toHaveLength(0);
  } finally {
    release?.();
    await pending;
  }
});

it("ignores a cancelled cold session that binds after a newer session has completed", async () => {
  let releaseInput!: () => void;
  let releaseStartup!: () => void;
  const inputGate = new Promise<void>((resolve) => {
    releaseInput = resolve;
  });
  const startupGate = new Promise<void>((resolve) => {
    releaseStartup = resolve;
  });
  let inputEntered = false;
  let startupEntered = false;
  let startupReturned = false;
  let starts = 0;
  service.extensionFactories.unshift((pi) => {
    pi.on("session_start", async () => {
      if (++starts !== 2) return;
      startupEntered = true;
      await startupGate;
      startupReturned = true;
    });
    pi.on("input", async (event) => {
      if (!event.text.includes("old input")) return;
      inputEntered = true;
      await inputGate;
    });
  });
  const host = await service.supervisor();
  const {
    metadata: { id },
  } = await host.createThread();
  ids.set("ALPHA", id);
  const old = host.sendMessage(id, { content: "ALPHA: old input" });
  let cold: Promise<void> | undefined;
  try {
    await vi.waitFor(() => expect(inputEntered).toBe(true));
    await host.cancelRun(id);
    await old;
    cold = host.sendMessage(id, { content: "ALPHA: cancelled cold request" });
    await vi.waitFor(() => expect(startupEntered).toBe(true));
    await host.cancelRun(id);
    await cold;
    complete.add("ALPHA");
    await host.sendMessage(id, { content: "ALPHA: newest request" });
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    const count = requests.length;
    releaseStartup();
    releaseInput();
    await vi.waitFor(() => expect(startupReturned).toBe(true));
    await delay(800);
    expect(requests).toHaveLength(count);
    expect(service.integrationBusy()).toBe(false);
    await expect(service.integrationSnapshot()).resolves.toBeDefined();
    const response = await piRoutes(() => service).request(
      `/threads/${id}/messages`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: { content: "ALPHA: API still works" } }),
      },
    );
    expect(response.status).toBe(204);
  } finally {
    releaseStartup();
    releaseInput();
    await Promise.allSettled([old, cold]);
  }
});

it("drops waiting input and waiting input when Stop wins during host replacement", async () => {
  let starts = 0;
  let replacing = false;
  const replacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Block during replacement session startup, after the old Pi host is disposed.
  service.extensionFactories.unshift((pi) => {
    pi.on("session_start", async () => {
      if (++starts === 2) {
        replacing = true;
        await replacement;
      }
    });
  });
  const id = await start();
  const host = await service.supervisor();
  const reloading = host.reloadThread(id);
  let waiting: Promise<void> | undefined;
  try {
    await vi.waitFor(() => expect(replacing).toBe(true));
    waiting = host.sendMessage(id, { content: "ALPHA: waiting before Stop" });
    const stopped = await piRoutes(() => service).request(
      `/threads/${id}/cancel`,
      { method: "POST" },
    );
    expect(stopped.status).toBe(204);
    release?.();
    await Promise.all([reloading, waiting]);
    await delay(800);
    expect(requests).toHaveLength(2);
    expect((await host.getThread(id)).metadata.status).toBe("idle");
    // A later explicit request is still allowed to finish the preserved plan.
    complete.add("ALPHA");
    await host.sendMessage(id, { content: "ALPHA: continue after Stop" });
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
  } finally {
    release?.();
    await Promise.allSettled([reloading, waiting]);
  }
});

it("does not queue a new run when stopped during a slow settled extension", async () => {
  let entered = false;
  const slowExtension = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.extensionFactories.push((pi) => {
    pi.on("agent_settled", async () => {
      if (entered) return;
      entered = true;
      await slowExtension;
    });
  });
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  ids.set("ALPHA", metadata.id);
  try {
    await host.sendMessage(metadata.id, {
      content: "ALPHA: execute a long task",
    });
    await vi.waitFor(() => expect(entered).toBe(true));
    await delay(800);
    await host.cancelRun(metadata.id);
    release?.();
    await delay(800);
    expect(requests).toHaveLength(2);
  } finally {
    release?.();
  }
});

it.each([
  { action: "stop", fresh: false },
  { action: "stop", fresh: true },
  { action: "archive", fresh: false },
  { action: "dispose", fresh: false },
])(
  "does not restart input after asynchronous authentication ($action, fresh model: $fresh)",
  async ({ action, fresh }) => {
    const host = await service.supervisor();
    const {
      metadata: { id },
    } = await host.createThread();
    ids.set("ALPHA", id);
    let entered = false;
    let authReturned = false;
    const auth = new Promise<string>((resolve) => {
      release = () => {
        authReturned = true;
        resolve("fixture-key");
      };
    });
    const runtime = (service as any).modelRuntime;
    const configured = vi
      .spyOn(runtime, "hasConfiguredAuth")
      .mockReturnValueOnce(false);
    const checking = vi
      .spyOn(runtime, "checkAuth")
      .mockImplementationOnce(() => {
        entered = true;
        return auth;
      });
    const pending = host.sendMessage(id, {
      content: "ALPHA: stopped auth preflight",
    });
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      if (action === "archive") await host.archiveThread(id);
      else if (action === "dispose") await service.dispose();
      else await host.cancelRun(id);
      await pending;
      expect(requests).toHaveLength(0);
      if (fresh) {
        await host.setModel(id, { provider: "fixture", modelId: "model-b" });
        complete.add("ALPHA");
        await host.sendMessage(id, { content: "ALPHA: explicit new request" });
        await vi.waitFor(async () =>
          expect((await host.getThread(id)).metadata.status).toBe("idle"),
        );
        await vi.waitFor(async () =>
          expect((await host.getThread(id)).metadata.status).toBe("idle"),
        );
      }
      const count = requests.length;
      const metrics = structuredClone(service.getMetrics(id));
      release?.();
      await vi.waitFor(() => expect(authReturned).toBe(true));
      await delay(800);
      expect(requests).toHaveLength(count);
      expect(service.getMetrics(id)).toEqual(metrics);
      if (action === "dispose") return;
      const snapshot = await host.getThread(id);
      expect(JSON.stringify(snapshot.messages)).not.toContain(
        "stopped auth preflight",
      );
      expect(snapshot.lastError).toBeUndefined();
      if (fresh) expect(snapshot.metadata.config?.modelId).toBe("model-b");
    } finally {
      release?.();
      await pending;
      configured.mockRestore();
      checking.mockRestore();
    }
  },
);

it.each([false, true])(
  "releases cancelled API preparation and ignores its late result (throws: %s)",
  async (throws) => {
    const host = await service.supervisor();
    const {
      metadata: { id },
    } = await host.createThread();
    ids.set("ALPHA", id);
    let preparing = false;
    let returned = false;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const skills = (service as any).skills;
    const scan = skills.scan.bind(skills);
    const scanning = vi
      .spyOn(skills, "scan")
      .mockImplementationOnce(async () => {
        preparing = true;
        await held;
        returned = true;
        if (throws) throw new Error("Late cancelled scan failure");
        return scan();
      });
    const routes = piRoutes(() => service);
    const message = (content: string) =>
      routes.request(`/threads/${id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: { content } }),
      });
    const pending = message("ALPHA: stopped preparation");
    try {
      await vi.waitFor(() => expect(preparing).toBe(true));
      expect(
        (await routes.request(`/threads/${id}/cancel`, { method: "POST" }))
          .status,
      ).toBe(204);
      expect((await pending).status).toBe(204);
      complete.add("ALPHA");
      expect((await message("ALPHA: fresh API request")).status).toBe(204);
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      expect(returned).toBe(false);
      const count = requests.length;
      release?.();
      await vi.waitFor(() => expect(returned).toBe(true));
      await delay(800);
      expect(requests).toHaveLength(count);
      expect((await host.getThread(id)).lastError).toBeUndefined();
    } finally {
      release?.();
      await pending;
      scanning.mockRestore();
    }
  },
);

it.each([
  { stage: "auth", action: "takeBack" },
  { stage: "before_agent_start", action: "takeBack" },
  { stage: "auth", action: "stop" },
  { stage: "before_agent_start", action: "stop" },
])(
  "revokes preflight without cancelling fresh work ($stage, $action)",
  async ({ stage, action }) => {
    let releaseOld!: () => void;
    let releaseFresh!: () => void;
    let entered = false;
    let returned = false;
    const oldGate = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    const freshGate = new Promise<void>((resolve) => {
      releaseFresh = resolve;
    });
    release = () => {
      releaseOld();
      releaseFresh();
    };
    const host = await service.supervisor();
    let configured: ReturnType<typeof vi.spyOn> | undefined;
    let checking: ReturnType<typeof vi.spyOn> | undefined;
    if (stage === "before_agent_start")
      service.extensionFactories.push((pi) => {
        pi.on("before_agent_start", async (event) => {
          if (!event.prompt?.includes("old held preflight")) return;
          entered = true;
          await oldGate;
          returned = true;
        });
      });
    const {
      metadata: { id },
    } = await host.createThread();
    if (stage === "auth") {
      const runtime = (service as any).modelRuntime;
      configured = vi
        .spyOn(runtime, "hasConfiguredAuth")
        .mockReturnValueOnce(false);
      checking = vi
        .spyOn(runtime, "checkAuth")
        .mockImplementationOnce(async () => {
          entered = true;
          await oldGate;
          returned = true;
          return { apiKey: "fixture" };
        });
    }
    ids.set("ALPHA", id);
    const pending = host.sendMessage(id, {
      content: "ALPHA: old held preflight",
    });
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      const revoke =
        action === "stop"
          ? host.cancelRun(id)
          : host.clearQueue(id).then((queue) => {
              expect(queue.followUp).toEqual(["ALPHA: old held preflight"]);
            });
      expect(
        await Promise.race([
          revoke.then(() => true),
          delay(500).then(() => false),
        ]),
      ).toBe(true);
      await revoke;
      await pending;
      gate = async () => freshGate;
      await host.sendMessage(id, {
        content: "ALPHA: fresh explicit input",
        streamingBehavior: "followUp",
      });
      if (stage === "auth")
        await vi.waitFor(() => expect(requests).toHaveLength(1));
      releaseOld();
      await vi.waitFor(() => expect(returned).toBe(true));
      if (stage === "before_agent_start")
        await vi.waitFor(() => expect(requests).toHaveLength(1), {
          timeout: 500,
        });
      await delay(100);
      const snapshot = await host.getThread(id);
      expect(snapshot.metadata.status).toBe("running");
      expect(JSON.stringify(snapshot.messages)).not.toContain(
        "old held preflight",
      );
      expect(snapshot.lastError).toBeUndefined();
    } finally {
      configured?.mockRestore();
      checking?.mockRestore();
      release?.();
      await pending;
      await host.cancelRun(id);
    }
  },
);

it("taken-back auth does not execute after reload", async () => {
  let releaseOld!: () => void;
  let entered = false;
  let returned = false;
  const oldGate = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  release = releaseOld;
  const host = await service.supervisor();
  const {
    metadata: { id },
  } = await host.createThread();
  ids.set("ALPHA", id);
  const runtime = (service as any).modelRuntime;
  const configured = vi
    .spyOn(runtime, "hasConfiguredAuth")
    .mockReturnValueOnce(false);
  const checking = vi
    .spyOn(runtime, "checkAuth")
    .mockImplementationOnce(async () => {
      entered = true;
      await oldGate;
      returned = true;
      return { apiKey: "fixture" };
    });
  const pending = host.sendMessage(id, { content: "ALPHA: taken back auth" });
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    expect((await host.clearQueue(id)).followUp).toEqual([
      "ALPHA: taken back auth",
    ]);
    await pending;
    await host.reloadThread(id);
    releaseOld();
    await vi.waitFor(() => expect(returned).toBe(true));
    await delay(800);
    expect(requests).toHaveLength(0);
  } finally {
    configured.mockRestore();
    checking.mockRestore();
    release?.();
    await pending;
    await host.cancelRun(id);
  }
});

it.each(["stop", "archive"] as const)(
  "does not restart when %s wins during taking back startup",
  async (action) => {
    let entered = false;
    let releaseOld!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    release = releaseOld;
    service.extensionFactories.push((pi) => {
      pi.on("before_agent_start", async (event) => {
        if (!event.prompt?.includes("old startup")) return;
        entered = true;
        await held;
      });
    });
    const host = await service.supervisor();
    const {
      metadata: { id },
    } = await host.createThread();
    ids.set("ALPHA", id);
    const pending = host.sendMessage(id, { content: "ALPHA: old startup" });
    let takingBack: Promise<unknown> | undefined;
    let cancelling: Promise<unknown> | undefined;
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      takingBack = host.clearQueue(id);
      cancelling =
        action === "stop" ? host.cancelRun(id) : host.archiveThread(id);
      expect(
        await Promise.race([
          cancelling.then(() => true),
          delay(500).then(() => false),
        ]),
      ).toBe(true);
      await Promise.all([pending, takingBack, cancelling]);
      releaseOld();
      await delay(800);
      expect(requests).toHaveLength(0);
      expect((await host.getThread(id)).metadata.archived).toBe(
        action === "archive",
      );
    } finally {
      release?.();
      await Promise.allSettled([pending, takingBack, cancelling]);
    }
  },
);

it.each(["auth", "before_agent_start"])(
  "failed take-back handoff keeps input available for retry (%s)",
  async (stage) => {
    let entered = false;
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    release = releaseOld;
    if (stage === "before_agent_start")
      service.extensionFactories.push((pi) => {
        pi.on("before_agent_start", async (event) => {
          if (!event.prompt?.includes("recover after handoff error")) return;
          entered = true;
          await oldGate;
        });
      });
    const host = await service.supervisor();
    const {
      metadata: { id },
    } = await host.createThread();
    ids.set("ALPHA", id);
    const runtime = (service as any).modelRuntime;
    const configured = vi.spyOn(runtime, "hasConfiguredAuth");
    const checking = vi.spyOn(runtime, "checkAuth");
    if (stage === "auth") {
      configured.mockReturnValueOnce(false);
      checking.mockImplementationOnce(async () => {
        entered = true;
        await oldGate;
        return { apiKey: "fixture" };
      });
    }
    const pending = host.sendMessage(id, {
      content: "ALPHA: recover after handoff error",
    });
    let loading: ReturnType<typeof vi.spyOn> | undefined;
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      loading = vi
        .spyOn(service.integrations.nativeSettings, "reload")
        .mockRejectedValueOnce(new Error("Transient handoff loading failure"));
      await expect(host.clearQueue(id)).rejects.toThrow(
        "Transient handoff loading failure",
      );
      await pending;
      expect(await host.clearQueue(id)).toEqual({
        steering: [],
        followUp: ["ALPHA: recover after handoff error"],
      });
      expect(await host.clearQueue(id)).toEqual({ steering: [], followUp: [] });
      releaseOld();
      await delay(100);
      expect(requests).toHaveLength(0);
      complete.add("ALPHA");
      await host.sendMessage(id, { content: "ALPHA: fresh after recovery" });
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      expect(JSON.stringify(requests)).not.toContain(
        "recover after handoff error",
      );
    } finally {
      loading?.mockRestore();
      configured.mockRestore();
      checking.mockRestore();
      release?.();
      await pending;
      await host.cancelRun(id);
    }
  },
);

it.each(["stop", "archive"] as const)(
  "a second %s does not wait for a startup retired by Stop",
  async (action) => {
    let entered = false;
    let releaseOld!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    release = releaseOld;
    service.extensionFactories.push((pi) => {
      pi.on("before_agent_start", async (event) => {
        if (!event.prompt?.includes("double stop startup")) return;
        entered = true;
        await held;
      });
    });
    const host = await service.supervisor();
    const {
      metadata: { id },
    } = await host.createThread();
    ids.set("ALPHA", id);
    const pending = host.sendMessage(id, {
      content: "ALPHA: double stop startup",
    });
    let first: Promise<unknown> | undefined;
    let second: Promise<unknown> | undefined;
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      first = host.cancelRun(id);
      second = action === "stop" ? host.cancelRun(id) : host.archiveThread(id);
      expect(
        await Promise.race([
          first.then(() => true),
          delay(500).then(() => false),
        ]),
      ).toBe(true);
      expect(
        await Promise.race([
          second.then(() => true),
          delay(500).then(() => false),
        ]),
      ).toBe(true);
      expect(requests).toHaveLength(0);
    } finally {
      release?.();
      await Promise.allSettled([pending, first, second]);
    }
  },
);
