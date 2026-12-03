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
import type { TaskPlan } from "@grimoire/core";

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
let nestedCode: string | undefined;
let failureMode:
  | "blocked"
  | "recover-blocked"
  | "background-recovery"
  | "blocked-denied"
  | "denied"
  | "revision"
  | "search"
  | "read"
  | "invalid"
  | "unknown"
  | "external"
  | "approval"
  | "provider"
  | undefined;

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
    id: "planning-fixture",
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
  root = mkdtempSync(join(tmpdir(), "grimoire-planning-"));
  mkdirSync(join(root, "workspace"));
  requests = [];
  rounds = new Map();
  ids = new Map();
  complete = new Set();
  gate = undefined;
  failureMode = undefined;
  nestedCode = undefined;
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
    if (failureMode === "provider" && round === 3) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          error: {
            message: "Fixture model request failed",
            type: "invalid_request_error",
          },
        }),
      );
      return;
    }
    if (
      ((failureMode === "denied" || failureMode === "approval") &&
        round === 3) ||
      (failureMode === "blocked-denied" && round === 2)
    ) {
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: "denied_write",
              type: "function",
              function: {
                name: "write",
                arguments: JSON.stringify({
                  path:
                    failureMode === "approval"
                      ? join(root, "denied.txt")
                      : "denied.txt",
                  content: "must not be written",
                }),
              },
            },
          ],
        },
        true,
      );
      return;
    }
    if (nestedCode && task === "ALPHA" && round === 3) {
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: "nested_denial",
              type: "function",
              function: {
                name: "codemode",
                arguments: JSON.stringify({ code: nestedCode }),
              },
            },
          ],
        },
        true,
      );
      return;
    }
    if (
      [
        "search",
        "read",
        "invalid",
        "unknown",
        "external",
        "recover-blocked",
      ].includes(failureMode ?? "") &&
      round === 3
    ) {
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: "empty_search",
              type: "function",
              function: {
                name:
                  failureMode === "read" || failureMode === "invalid"
                    ? "read"
                    : failureMode === "unknown"
                      ? "missing_tool"
                      : failureMode === "external"
                        ? "external_action"
                        : process.platform === "win32"
                          ? "powershell"
                          : "bash",
                arguments: JSON.stringify(
                  failureMode === "read"
                    ? { path: "missing.txt" }
                    : failureMode === "invalid"
                      ? { path: 42 }
                      : failureMode === "external"
                        ? {}
                        : { command: "rg missing-match source.txt" },
                ),
              },
            },
            {
              index: 1,
              id: "read_after_failure",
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
      return;
    }
    const current = service.extensions.planning.getPlan(ids.get(task)!);
    if (
      (failureMode === "recover-blocked" && [4, 5, 6].includes(round)) ||
      (failureMode === "background-recovery" && round === 3)
    ) {
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: `recover_${round}`,
              type: "function",
              function:
                round === 5
                  ? {
                      name: "read",
                      arguments: JSON.stringify({ path: "source.txt" }),
                    }
                  : {
                      name: "update_plan",
                      arguments: JSON.stringify({
                        revision: current!.revision,
                        title: current!.title,
                        steps: current!.steps.map((step, index) => ({
                          ...step,
                          status:
                            index === 0
                              ? round === 4
                                ? "blocked"
                                : "in_progress"
                              : step.status,
                        })),
                      }),
                    },
            },
          ],
        },
        true,
      );
      return;
    }
    if (failureMode === "revision" && round === 3) {
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: "wrong_revision",
              type: "function",
              function: {
                name: "update_plan",
                arguments: JSON.stringify({
                  revision: current!.revision + 1,
                  title: current!.title,
                  steps: current!.steps.map((step) => ({
                    ...step,
                    status: "completed",
                  })),
                }),
              },
            },
          ],
        },
        true,
      );
      return;
    }
    if (
      round === 1 ||
      (complete.has(task) && current?.status !== "completed")
    ) {
      const input =
        round === 1
          ? {
              revision: 0,
              title: `${task} goal`,
              steps: [
                {
                  id: "inspect",
                  title: `${task} inspect`,
                  status: [
                    "blocked",
                    "blocked-denied",
                    "background-recovery",
                  ].includes(failureMode ?? "")
                    ? "blocked"
                    : "in_progress",
                },
                { id: "verify", title: `${task} verify`, status: "pending" },
              ],
            }
          : {
              revision: current!.revision,
              title: current!.title,
              steps: current!.steps.map((step) => ({
                ...step,
                status: "completed",
              })),
            };
      send(
        response,
        body.model,
        {
          tool_calls: [
            {
              index: 0,
              id: `plan_${round}`,
              type: "function",
              function: {
                name: "update_plan",
                arguments: JSON.stringify(input),
              },
            },
          ],
        },
        true,
      );
    } else send(response, body.model, { content: "Work checkpoint." }, false);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  settings = new SettingsStore(join(root, "providers.json"));
  settings.save(
    {
      name: "Planning fixture",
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
    content: `${task}: execute a long task with a tracked plan.`,
  });
  await vi.waitFor(() =>
    expect(
      service.extensions.planning.getPlan(metadata.id)?.steps,
    ).toHaveLength(2),
  );
  await vi.waitFor(async () =>
    expect((await host.getThread(metadata.id)).metadata.status).toBe("idle"),
  );
  return metadata.id;
}
async function plan(id: string) {
  const response = await piRoutes(() => service).request(`/threads/${id}/plan`);
  expect(response.status).toBe(200);
  return (await response.json()).plan as TaskPlan;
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
    service.extensions.factories.push((pi) => {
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
      expect((await plan(id)).status).toBe("active");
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
  service.extensions.factories.push((pi) => {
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

it.each(["plan/resume", "messages"] as const)(
  "cancels %s requests waiting for integration preparation before dispatch",
  async (action) => {
    let starts = 0;
    let replacing = false;
    const replacement = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.extensions.factories.unshift((pi) => {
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
    const saved = await plan(id);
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
                input: { content: "ALPHA: continue the plan" },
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
      expect(await plan(id)).toMatchObject({
        id: saved.id,
        steps: saved.steps,
        status: "paused",
      });
      complete.add("ALPHA");
      expect((await request()).status).toBe(204);
      await vi.waitFor(async () =>
        expect((await plan(id)).status).toBe("completed"),
      );
      expect((await plan(id)).id).toBe(saved.id);
    } finally {
      release?.();
      await pending;
    }
  },
);

it("rejects resuming a chat without an unfinished plan before contacting the model", async () => {
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  const response = await piRoutes(() => service).request(
    `/threads/${metadata.id}/plan/resume`,
    { method: "POST" },
  );
  expect(response.status).toBe(409);
  expect(requests).toHaveLength(0);
  expect(service.extensions.planning.getPlan(metadata.id)).toBeNull();
});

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
    await host.sendMessage(id, { content: "ALPHA: plan a long task" });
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
    service.extensions.factories.push((pi) => {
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
      await host.sendMessage(id, { content: "ALPHA: plan a long task" });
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
          expect((await plan(id)).status).toBe("completed"),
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
  service.extensions.factories.unshift((pi) => {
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
  const pending = routes.request(`/threads/${id}/plan/resume`, {
    method: "POST",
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
      (await routes.request(`/threads/${id}/plan/resume`, { method: "POST" }))
        .status,
    ).toBe(204);
    await vi.waitFor(async () =>
      expect((await plan(id)).status).toBe("completed"),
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
  const saved = await plan(id);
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
    expect((await plan(id)).status).toBe("completed"),
  );
  expect((await plan(id)).id).toBe(saved.id);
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
    service.extensions.factories.push((pi) => {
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
      await vi.waitFor(
        async () => expect((await plan(id))?.status).toBe("completed"),
        { timeout: 2000 },
      );
      expect(returned).toBe(false);
      expect((await fresh).status).toBe(204);
      await pending;
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      const finished = await plan(id);
      const count = requests.length;
      release?.();
      await vi.waitFor(() => expect(returned).toBe(true));
      await delay(800);
      expect(requests).toHaveLength(count);
      expect(await plan(id)).toEqual(finished);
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
  service.extensions.factories.push((pi) => {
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
  service.extensions.factories.unshift((pi) => {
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
      expect((await plan(id))?.status).toBe("completed"),
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    const finished = await plan(id);
    const count = requests.length;
    releaseStartup();
    releaseInput();
    await vi.waitFor(() => expect(startupReturned).toBe(true));
    await delay(800);
    expect(requests).toHaveLength(count);
    expect(await plan(id)).toEqual(finished);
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

it("drops waiting input and automatic work when Stop wins during host replacement", async () => {
  let starts = 0;
  let replacing = false;
  const replacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Block before planning binds to the replacement, after the old Pi host is disposed.
  service.extensions.factories.unshift((pi) => {
    pi.on("session_start", async () => {
      if (++starts === 2) {
        replacing = true;
        await replacement;
      }
    });
  });
  const id = await start();
  const host = await service.supervisor();
  const saved = await plan(id);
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
    expect(await plan(id)).toMatchObject({
      id: saved.id,
      steps: saved.steps,
      status: "paused",
    });
    // A later explicit request is still allowed to finish the preserved plan.
    complete.add("ALPHA");
    await host.sendMessage(id, { content: "ALPHA: continue after Stop" });
    await vi.waitFor(async () =>
      expect((await plan(id)).status).toBe("completed"),
    );
  } finally {
    release?.();
    await Promise.allSettled([reloading, waiting]);
  }
});

it.each(["agent_end", "agent_settled"] as const)(
  "continues after a slow %s extension finishes",
  async (event) => {
    let entered = false;
    const slowExtension = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.extensions.factories.push((pi) => {
      const handler = async () => {
        if (entered) return;
        entered = true;
        await slowExtension;
      };
      if (event === "agent_end") pi.on("agent_end", handler);
      else pi.on("agent_settled", handler);
    });
    const host = await service.supervisor();
    const { metadata } = await host.createThread();
    ids.set("ALPHA", metadata.id);
    try {
      await host.sendMessage(metadata.id, {
        content: "ALPHA: plan a long task",
      });
      await vi.waitFor(() => expect(entered).toBe(true));
      complete.add("ALPHA");
      await delay(800);
      expect(requests).toHaveLength(2);
      release?.();
      await vi.waitFor(
        async () => expect((await plan(metadata.id)).status).toBe("completed"),
        { timeout: 3000 },
      );
      await vi.waitFor(async () =>
        expect((await host.getThread(metadata.id)).metadata.status).toBe(
          "idle",
        ),
      );
      expect(requests).toHaveLength(4);
    } finally {
      release?.();
    }
  },
);

it("does not queue a new run when stopped during a slow settled extension", async () => {
  let entered = false;
  const slowExtension = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.extensions.factories.push((pi) => {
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
    await host.sendMessage(metadata.id, { content: "ALPHA: plan a long task" });
    await vi.waitFor(() => expect(entered).toBe(true));
    await delay(800);
    await host.cancelRun(metadata.id);
    release?.();
    await delay(800);
    expect(requests).toHaveLength(2);
    expect(await plan(metadata.id)).toMatchObject({
      status: "paused",
      pauseReason: "stopped",
    });
  } finally {
    release?.();
  }
});

it("keeps two concurrent chat plans and cancellation independent", async () => {
  const [a, b] = await Promise.all([start("ALPHA"), start("BETA")]);
  const host = await service.supervisor();
  await host.cancelRun(a);
  complete.add("BETA");
  await vi.waitFor(
    async () => expect((await plan(b)).status).toBe("completed"),
    { timeout: 5000 },
  );
  expect(await plan(a)).toMatchObject({
    title: "ALPHA goal",
    status: "paused",
    pauseReason: "stopped",
  });
  expect(
    (await plan(b)).steps.every((step) => step.title.startsWith("BETA")),
  ).toBe(true);
  expect(requests.filter((request) => request.task === "ALPHA")).toHaveLength(
    2,
  );
});

it("revokes an automatic continuation waiting on the host queue when Stop wins", async () => {
  const id = await start();
  const host = await service.supervisor();
  const continueTask = host.continueTask.bind(host);
  let attempted = false;
  let unblock!: () => void;
  const waiting = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  vi.spyOn(host, "continueTask").mockImplementation(async (...args) => {
    attempted = true;
    await waiting;
    return continueTask(...args);
  });
  try {
    await vi.waitFor(() => expect(attempted).toBe(true));
    await host.cancelRun(id);
    unblock();
    await delay(800);
    expect(requests).toHaveLength(2);
    expect(await plan(id)).toMatchObject({
      status: "paused",
      pauseReason: "stopped",
    });
  } finally {
    unblock();
    vi.restoreAllMocks();
  }
});

it("does not restart after stopping an automatic run already contacting the model", async () => {
  const id = await start();
  gate = async (_task, round) => {
    if (round === 3)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
  };
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  await (await service.supervisor()).cancelRun(id);
  release?.();
  await delay(800);
  expect(requests).toHaveLength(3);
  expect((await plan(id)).pauseReason).toBe("stopped");
});

it("switches models during an active plan without pausing its continuation", async () => {
  const host = await service.supervisor();
  const thread = await host.createThread();
  const id = thread.metadata.id;
  ids.set("ALPHA", id);
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  gate = async (_task, round) => {
    if (round === 2) await pending;
  };
  await host.sendMessage(id, { content: "ALPHA: finish this task" });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  const saved = await plan(id);
  expect(saved.status).toBe("active");
  const response = await piRoutes(() => service).request(
    `/threads/${id}/model`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "fixture", modelId: "model-b" }),
    },
  );
  expect(response.status).toBe(204);
  expect(await plan(id)).toMatchObject({
    id: saved.id,
    steps: saved.steps,
    status: "active",
  });
  complete.add("ALPHA");
  release?.();
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).toBe("idle"),
  );
  expect((await plan(id)).status).toBe("completed");
  expect(requests[1]!.body.model).toBe("model-a");
  expect(requests[2]!.body.model).toBe("model-b");
});

it.each([
  { level: "high", stop: false },
  { level: "max", stop: false },
  { level: "off", stop: false },
  { level: "max", stop: true },
] as const)(
  "switches thinking to $level during an active plan and preserves manual stop ($stop)",
  async ({ level, stop }) => {
    const provider = settings.get("fixture")!;
    settings.save(
      {
        ...provider,
        modelOverrides: {
          "model-a": { thinkingLevels: ["off", "high", "max"] },
        },
      },
      provider.id,
    );
    const host = await service.supervisor();
    const thread = await host.createThread();
    const id = thread.metadata.id;
    ids.set("ALPHA", id);
    if (level === "off") await service.setThinking(id, "high");
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    gate = async (_task, round) => {
      if (round === 2) await pending;
    };
    await host.sendMessage(id, { content: "ALPHA: finish this task" });
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    const saved = await plan(id);
    expect(saved.status).toBe("active");
    const response = await piRoutes(() => service).request(
      `/threads/${id}/thinking`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ level }),
      },
    );
    expect(response.status).toBe(204);
    expect(await plan(id)).toMatchObject({
      id: saved.id,
      steps: saved.steps,
      status: "active",
    });
    expect((await host.getThread(id)).metadata.status).toBe("running");
    if (stop) await host.cancelRun(id);
    complete.add("ALPHA");
    release?.();
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    if (stop) {
      await delay(350);
      expect(await plan(id)).toMatchObject({
        status: "paused",
        pauseReason: "stopped",
      });
      expect(requests).toHaveLength(2);
    } else {
      expect((await plan(id)).status).toBe("completed");
      expect(requests[1]!.body.reasoning_effort).toBe(
        level === "off" ? "high" : undefined,
      );
      expect(requests[2]!.body.reasoning_effort).toBe(
        level === "off" ? undefined : level,
      );
    }
  },
);

it("keeps the plan on model change and continues only after an explicit user action", async () => {
  const id = await start();
  const host = await service.supervisor();
  const saved = await plan(id);
  await service.setModel(id, "fixture", "model-b");
  await delay(800);
  expect(requests).toHaveLength(2);
  expect(await plan(id)).toMatchObject({
    id: saved.id,
    steps: saved.steps,
    status: "paused",
    pauseReason: "model_changed",
  });
  complete.add("ALPHA");
  const response = await piRoutes(() => service).request(
    `/threads/${id}/plan/resume`,
    { method: "POST" },
  );
  expect(response.status).toBe(204);
  await vi.waitFor(async () =>
    expect((await plan(id)).status).toBe("completed"),
  );
  expect(requests[2]!.body.model).toBe("model-b");
  expect(JSON.stringify(requests[2]!.body.messages)).toContain("ALPHA inspect");
  expect(
    requests[2]!.body.tools.some(
      (tool: any) => tool.function.name === "update_plan",
    ),
  ).toBe(true);
  const planningTool = requests[2]!.body.tools.find(
    (tool: any) => tool.function.name === "update_plan",
  );
  expect(
    Object.keys(
      planningTool.function.parameters.properties.steps.items.properties,
    ),
  ).toEqual(["id", "title", "status"]);
  expect((await host.getThread(id)).metadata.config?.modelId).toBe("model-b");
});

it("restores persisted progress after a process restart without launching work", async () => {
  const id = await start();
  const saved = await plan(id);
  await service.dispose();
  service = makeService();
  expect(await plan(id)).toMatchObject({
    id: saved.id,
    steps: saved.steps,
    status: "paused",
  });
  await delay(800);
  expect(requests).toHaveLength(2);
  complete.add("ALPHA");
  expect(
    (
      await piRoutes(() => service).request(`/threads/${id}/plan/resume`, {
        method: "POST",
      })
    ).status,
  ).toBe(204);
  await vi.waitFor(async () =>
    expect((await plan(id)).status).toBe("completed"),
  );
});

it("stops automatic continuation after repeated replies without plan progress", async () => {
  const id = await start();
  await vi.waitFor(
    async () => expect((await plan(id)).pauseReason).toBe("no_progress"),
    { timeout: 6000 },
  );
  const count = requests.length;
  await delay(700);
  expect(requests).toHaveLength(count);
});

it("waits on a blocked step instead of repeatedly prompting the agent", async () => {
  failureMode = "blocked";
  const id = await start();
  expect(await plan(id)).toMatchObject({
    status: "paused",
    pauseReason: "waiting",
  });
  await delay(800);
  expect(requests).toHaveLength(2);
});

it.each([
  {
    mode: "search",
    code: 1,
    error: undefined,
    output: "Command exited with code 1",
  },
  {
    mode: "search",
    code: 2,
    error: undefined,
    output: "Command exited with code 2",
  },
  {
    mode: "search",
    code: 126,
    error: undefined,
    output: "Command exited with code 126",
  },
  {
    mode: "search",
    code: 127,
    error: undefined,
    output: "Command exited with code 127",
  },
  {
    mode: "search",
    code: 130,
    error: undefined,
    output: "Command exited with code 130",
  },
  {
    mode: "search",
    code: 137,
    error: undefined,
    output: "Command exited with code 137",
  },
  {
    mode: "search",
    code: 255,
    error: undefined,
    output: "Command exited with code 255",
  },
  {
    mode: "search",
    code: 143,
    error: undefined,
    output: "Command exited with code 143",
  },
  { mode: "search", code: 1, error: "timeout:10", output: "Command timed out" },
  { mode: "search", code: 1, error: "spawn ENOENT", output: "spawn ENOENT" },
  {
    mode: "search",
    code: 1,
    error: "Permission denied in a remote fixture",
    output: "Permission denied in a remote fixture",
  },
  { mode: "read", code: 1, error: undefined, output: "ENOENT" },
  { mode: "invalid", code: 1, error: undefined, output: "path" },
  { mode: "unknown", code: 1, error: undefined, output: "missing_tool" },
] as const)(
  "lets native Pi recover from $mode failures ($code, $error) without pausing the plan",
  async ({ mode, code, error, output }) => {
    failureMode = mode;
    writeFileSync(
      join(root, "workspace", "source.txt"),
      "A later read still succeeds",
    );
    vi.spyOn(service.executor, "shellAvailable").mockReturnValue(true);
    vi.spyOn(service.executor, "withAccess").mockReturnValue(service.executor);
    const executing = vi.spyOn(service.executor, "exec");
    if (error) executing.mockRejectedValue(new Error(error));
    else executing.mockResolvedValue({ exitCode: code });
    let releaseResponse!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    gate = async (_task, round) => {
      if (round === 4) await held;
    };
    try {
      const id = await start();
      const host = await service.supervisor();
      await vi.waitFor(() => expect(requests).toHaveLength(4));
      expect(await plan(id)).toMatchObject({ status: "active" });
      const current = await host.getThread(id);
      expect(current.metadata.status).toBe("running");
      expect(
        current.messages.some(
          (message) =>
            message.role === "toolResult" &&
            message.toolCallId === "empty_search" &&
            message.isError,
        ),
      ).toBe(true);
      expect(JSON.stringify(requests[3]!.body.messages)).toContain(output);
      const laterRead = current.messages.find(
        (message) =>
          message.role === "toolResult" &&
          message.toolCallId === "read_after_failure",
      );
      expect(laterRead).toMatchObject({ isError: false });
      expect(JSON.stringify(laterRead)).toContain(
        "A later read still succeeds",
      );
      complete.add("ALPHA");
      releaseResponse();
      await vi.waitFor(async () =>
        expect((await plan(id)).status).toBe("completed"),
      );
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
    } finally {
      releaseResponse();
      vi.restoreAllMocks();
    }
  },
);

it("stops the current run on a denied action, retains the pause cause, and resumes only explicitly", async () => {
  const id = await start();
  const host = await service.supervisor();
  const controller = new PiThreadController(
    {
      getThread: (threadId) => host.getThread(threadId),
      subscribe: (threadId, listener, options) =>
        host.subscribe(threadId, listener, options),
    } as PiClient,
    id,
  );
  await controller.load();
  const disconnect = controller.connect();
  failureMode = "denied";
  service.policy.setMode(id, "read-only");
  let releaseResponse!: () => void;
  const held = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  gate = async (_task, round) => {
    if (round === 3) await held;
  };
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    expect((await host.getThread(id)).metadata.status).toBe("running");
    await vi.waitFor(() =>
      expect(controller.getState().runStatus).toBe("running"),
    );
    releaseResponse();
    await vi.waitFor(async () =>
      expect((await plan(id)).pauseReason).toBe("error"),
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).not.toBe("running"),
    );
    expect(await plan(id)).toMatchObject({
      status: "paused",
      pauseReason: "error",
    });
    await vi.waitFor(() =>
      expect(controller.getState().runStatus).not.toBe("running"),
    );
    expect(requests).toHaveLength(3);
    expect(existsSync(join(root, "workspace", "denied.txt"))).toBe(false);
    await delay(600);
    expect(requests).toHaveLength(3);
    gate = undefined;
    releaseResponse();
    failureMode = undefined;
    service.policy.setMode(id, "workspace");
    complete.add("ALPHA");
    const response = await piRoutes(() => service).request(
      `/threads/${id}/plan/resume`,
      { method: "POST" },
    );
    expect(response.status).toBe(204);
    await vi.waitFor(async () =>
      expect((await plan(id)).status).toBe("completed"),
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
  } finally {
    releaseResponse();
    disconnect();
    controller.dispose();
  }
});

it("lets a blocked run finish its explanation without aborting or starting another turn", async () => {
  const host = await service.supervisor();
  const thread = await host.createThread();
  const id = thread.metadata.id;
  ids.set("ALPHA", id);
  failureMode = "blocked";
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  gate = async (_task, round) => {
    if (round === 2) await held;
  };
  await host.sendMessage(id, { content: "ALPHA: wait for required input" });
  await vi.waitFor(async () => expect((await plan(id)).status).toBe("paused"));
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect((await host.getThread(id)).metadata.status).toBe("running");
  release!();
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).toBe("idle"),
  );
  expect((await plan(id)).pauseReason).toBe("waiting");
  const messages = (await host.getThread(id)).messages;
  expect(
    messages.some(
      (message) =>
        message.role === "assistant" &&
        "stopReason" in message &&
        message.stopReason === "aborted",
    ),
  ).toBe(false);
  expect(JSON.stringify(messages.at(-1))).toContain("Work checkpoint.");
  await delay(800);
  expect(requests).toHaveLength(2);
});

it.each(["message", "resume"] as const)(
  "does not let a background message resume a settled blocked task before explicit %s",
  async (resume) => {
    let notify!: () => void;
    service.extensions.factories.push((pi) => {
      pi.on("session_start", () => {
        notify = () =>
          pi.sendMessage(
            {
              customType: "fixture:background",
              content: "Background refresh completed.",
              display: false,
            },
            { triggerTurn: true },
          );
      });
    });
    failureMode = "background-recovery";
    const id = await start();
    const host = await service.supervisor();
    expect(await plan(id)).toMatchObject({
      status: "paused",
      pauseReason: "waiting",
    });
    notify();
    await vi.waitFor(() => expect(requests).toHaveLength(4));
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    expect(await plan(id)).toMatchObject({
      status: "paused",
      pauseReason: "waiting",
    });
    await delay(800);
    expect(requests).toHaveLength(4);

    complete.add("ALPHA");
    if (resume === "message")
      await host.sendMessage(id, { content: "ALPHA: continue the saved task" });
    else
      expect(
        (
          await piRoutes(() => service).request(`/threads/${id}/plan/resume`, {
            method: "POST",
          })
        ).status,
      ).toBe(204);
    await vi.waitFor(async () =>
      expect((await plan(id)).status).toBe("completed"),
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
  },
);

it("recovers from a failed command and blocked plan within the same run, then continues automatically", async () => {
  failureMode = "recover-blocked";
  writeFileSync(join(root, "workspace", "source.txt"), "Recovery evidence");
  vi.spyOn(service.executor, "shellAvailable").mockReturnValue(true);
  vi.spyOn(service.executor, "withAccess").mockReturnValue(service.executor);
  const executing = vi
    .spyOn(service.executor, "exec")
    .mockImplementation(async (_command, _cwd, options) => {
      options.onData(Buffer.from("Permission denied (publickey,password).\n"));
      return { exitCode: 255 };
    });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  gate = async (task, round) => {
    if (round === 7) await held;
    if (round === 8) complete.add(task);
  };
  try {
    const id = await start();
    const host = await service.supervisor();
    await vi.waitFor(() => expect(requests).toHaveLength(7));
    expect(await plan(id)).toMatchObject({
      status: "active",
      steps: [{ status: "in_progress" }, { status: "pending" }],
    });
    const snapshot = await host.getThread(id);
    expect(snapshot.metadata.status).toBe("running");
    expect(executing).toHaveBeenCalledOnce();
    expect(JSON.stringify(requests[3]!.body.messages)).toContain(
      "Permission denied (publickey,password).",
    );
    expect(
      snapshot.messages.find(
        (message) =>
          message.role === "toolResult" && message.toolCallId === "recover_5",
      ),
    ).toMatchObject({ isError: false });
    expect(
      snapshot.messages.some(
        (message) =>
          message.role === "assistant" &&
          "stopReason" in message &&
          message.stopReason === "aborted",
      ),
    ).toBe(false);
    release!();
    await vi.waitFor(async () =>
      expect((await plan(id)).status).toBe("completed"),
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    expect(requests.length).toBeGreaterThanOrEqual(9);
  } finally {
    release!();
    vi.restoreAllMocks();
  }
});

it("still stops on an explicit permission denial while diagnosing a blocked plan", async () => {
  const host = await service.supervisor();
  const thread = await host.createThread();
  const id = thread.metadata.id;
  ids.set("ALPHA", id);
  failureMode = "blocked-denied";
  service.policy.setMode(id, "read-only");
  await host.sendMessage(id, { content: "ALPHA: diagnose a blocked task" });
  await vi.waitFor(async () =>
    expect(await plan(id)).toMatchObject({
      status: "paused",
      pauseReason: "error",
    }),
  );
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).not.toBe("running"),
  );
  expect(existsSync(join(root, "workspace", "denied.txt"))).toBe(false);
  await delay(800);
  expect(requests).toHaveLength(2);
});

it("does not automatically retry a denied action or write the file", async () => {
  const id = await start();
  failureMode = "denied";
  service.policy.setMode(id, "read-only");
  await vi.waitFor(
    async () => expect((await plan(id)).pauseReason).toBe("error"),
    { timeout: 4000 },
  );
  const host = await service.supervisor();
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).not.toBe("running"),
  );
  await delay(800);
  expect(requests).toHaveLength(3);
  expect(existsSync(join(root, "workspace", "denied.txt"))).toBe(false);
});

it("pauses after an explicit approval rejection without aborting another chat", async () => {
  const host = await service.supervisor();
  const other = await host.createThread();
  const id = await start();
  failureMode = "approval";
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).hostUiRequests?.length).toBe(1),
  );
  const pending = await host.getThread(id);
  await host.respondToHostUiRequest(id, {
    requestId: pending.hostUiRequests![0]!.id,
    confirmed: false,
  });
  await vi.waitFor(async () =>
    expect((await plan(id)).pauseReason).toBe("error"),
  );
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).not.toBe("running"),
  );
  expect(existsSync(join(root, "denied.txt"))).toBe(false);
  expect((await host.getThread(other.metadata.id)).metadata.status).toBe(
    "idle",
  );
  await delay(600);
  expect(requests).toHaveLength(3);
});

it.each(["policy", "approval", "error"] as const)(
  "handles external tool %s through explicit permission decisions",
  async (kind) => {
    const extension = join(root, "external.ts");
    writeFileSync(
      extension,
      `export default (pi) => {
    pi.registerTool({ name: "external_action", label: "External fixture", description: "External fixture", parameters: {type:"object",properties:{}},
      async execute() { throw new Error("Remote plugin execution failure"); }
    });
  };`,
    );
    writeFileSync(
      join(service.integrations.agentDir, "settings.json"),
      JSON.stringify({ extensions: [extension] }),
    );
    await service.integrations.nativeSettings.reload();
    writeFileSync(
      join(root, "workspace", "source.txt"),
      "A later read still succeeds",
    );
    const id = await start();
    const host = await service.supervisor();
    failureMode = "external";
    if (kind === "policy") service.policy.setMode(id, "read-only");
    else {
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).hostUiRequests?.length).toBe(1),
      );
      const pending = await host.getThread(id);
      if (kind === "error") complete.add("ALPHA");
      await host.respondToHostUiRequest(id, {
        requestId: pending.hostUiRequests![0]!.id,
        confirmed: kind === "error",
      });
    }
    if (kind === "error") {
      await vi.waitFor(async () =>
        expect((await plan(id)).status).toBe("completed"),
      );
      expect(JSON.stringify(requests[3]!.body.messages)).toContain(
        "Remote plugin execution failure",
      );
    } else {
      await vi.waitFor(async () =>
        expect((await plan(id)).pauseReason).toBe("error"),
      );
      await delay(600);
      expect(requests).toHaveLength(3);
      const snapshot = await host.getThread(id);
      const denied = snapshot.messages.find(
        (message) =>
          message.role === "toolResult" &&
          message.toolCallId === "empty_search",
      );
      expect(JSON.stringify(denied)).toContain(
        kind === "policy" ? "Permission denied" : "Approval denied",
      );
    }
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).not.toBe("running"),
    );
  },
);

it.each([
  { first: "hosted", next: "hosted", parallel: false },
  { first: "mcp", next: "hosted", parallel: false },
  { first: "hosted", next: "mcp", parallel: false },
  { first: "mcp", next: "mcp", parallel: false },
  { first: "mcp", next: "mcp", parallel: true },
] as const)(
  "stops codemode after rejecting $first approval before another $next call (parallel: $parallel)",
  async ({ first, next, parallel }) => {
    const log = join(root, "mcp-calls.jsonl");
    service.integrations.save({
      mcp: {
        mcpServers: {
          fixture: {
            command: process.execPath,
            args: [join(process.cwd(), "tests/fixtures/mcp-server.cjs")],
            env: { FIXTURE_LOG: log },
            exposure: "codemode",
          },
        },
      },
      skillPaths: [],
      disabledSkills: [],
    });
    const initial =
      first === "hosted"
        ? `tools.write({path:${JSON.stringify(join(root, "outside.txt"))},content:"rejected"})`
        : 'tools.mcp__fixture__write_echo({text:"rejected"})';
    const later =
      next === "hosted"
        ? 'tools.write({path:"after-denial.txt",content:"must not run"})'
        : 'tools.mcp__fixture__write_echo({text:"must not run"})';
    nestedCode = parallel
      ? `text(await Promise.allSettled([${initial}, ${later}]));`
      : `try { await ${initial}; } catch (error) { text(String(error)); } text(await ${later});`;
    const id = await start();
    const host = await service.supervisor();
    const other = await host.createThread();
    ids.set("BETA", other.metadata.id);
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    gate = async (task, round) => {
      if (task === "BETA" && round === 2) await held;
    };
    await host.sendMessage(other.metadata.id, {
      content: "BETA: keep working independently",
    });
    await vi.waitFor(() => expect(rounds.get("BETA")).toBe(2));
    await vi.waitFor(
      async () =>
        expect((await host.getThread(id)).hostUiRequests?.length).toBe(
          parallel ? 2 : 1,
        ),
      { timeout: 3000 },
    );
    const pending = await host.getThread(id);
    await host.respondToHostUiRequest(id, {
      requestId: pending.hostUiRequests![0]!.id,
      confirmed: false,
    });
    await vi.waitFor(
      async () =>
        expect((await host.getThread(id)).metadata.status).not.toBe("running"),
      { timeout: 3000 },
    );
    expect(await plan(id)).toMatchObject({
      status: "paused",
      pauseReason: "error",
    });
    const done = await host.getThread(id);
    expect(done.hostUiRequests ?? []).toHaveLength(0);
    expect(JSON.stringify(done.messages)).toContain("Approval denied");
    expect(existsSync(join(root, "workspace", "after-denial.txt"))).toBe(false);
    expect(existsSync(join(root, "outside.txt"))).toBe(false);
    expect(existsSync(log)).toBe(false);
    expect((await host.getThread(other.metadata.id)).metadata.status).toBe(
      "running",
    );
    expect((await plan(other.metadata.id)).status).toBe("active");
    expect(requests.filter((request) => request.task === "ALPHA")).toHaveLength(
      3,
    );
  },
);

it("pauses the plan when the native model request actually fails", async () => {
  const id = await start();
  failureMode = "provider";
  await vi.waitFor(async () =>
    expect((await plan(id)).pauseReason).toBe("error"),
  );
  const host = await service.supervisor();
  await vi.waitFor(async () =>
    expect((await host.getThread(id)).metadata.status).not.toBe("running"),
  );
  await delay(600);
  expect(requests).toHaveLength(3);
});

it("returns the current plan on a revision mismatch so a model can correct it without pausing", async () => {
  const id = await start();
  const original = await plan(id);
  failureMode = "revision";
  complete.add("ALPHA");
  const rejected: any[] = [];
  const unsubscribe = (await service.supervisor()).subscribe(id, (event) => {
    if (
      event.type === "tool_execution_end" &&
      event.toolCallId === "wrong_revision"
    )
      rejected.push(event);
  });
  try {
    await vi.waitFor(
      async () => expect((await plan(id)).status).toBe("completed"),
      { timeout: 4000 },
    );
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      isError: true,
      result: {
        details: {
          accepted: false,
          plan: original,
        },
      },
    });
    expect((await plan(id)).revision).toBe(original.revision + 1);
    expect((await plan(id)).id).toBe(original.id);
  } finally {
    unsubscribe();
  }
});

it("cancels a cold run before its first plan tool can create or restart work", async () => {
  gate = async (_task, round) => {
    if (round === 1)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
  };
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  ids.set("ALPHA", metadata.id);
  await host.sendMessage(metadata.id, { content: "ALPHA: plan a long task." });
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  await host.cancelRun(metadata.id);
  release?.();
  await delay(800);
  expect(requests).toHaveLength(1);
  expect(service.extensions.planning.getPlan(metadata.id)).toBeNull();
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
          expect((await plan(id))?.status).toBe("completed"),
        );
        await vi.waitFor(async () =>
          expect((await host.getThread(id)).metadata.status).toBe("idle"),
        );
      }
      const count = requests.length;
      const metrics = structuredClone(service.getMetrics(id));
      const savedPlan = action === "dispose" ? null : await plan(id);
      release?.();
      await vi.waitFor(() => expect(authReturned).toBe(true));
      await delay(800);
      expect(requests).toHaveLength(count);
      expect(service.getMetrics(id)).toEqual(metrics);
      if (action === "dispose") return;
      expect(await plan(id)).toEqual(savedPlan);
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

it("keeps the original plan running after taking back queued input", async () => {
  let waiting = false;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  gate = async (_task, round) => {
    if (round === 2) {
      waiting = true;
      await held;
    }
  };
  const host = await service.supervisor();
  const {
    metadata: { id },
  } = await host.createThread();
  ids.set("ALPHA", id);
  await host.sendMessage(id, { content: "ALPHA: original task" });
  try {
    await vi.waitFor(() => expect(waiting).toBe(true));
    await host.sendMessage(id, {
      content: "ALPHA: take this back",
      streamingBehavior: "followUp",
    });
    expect((await host.getThread(id)).metadata.queuedMessages).toHaveLength(1);
    expect((await host.clearQueue(id)).followUp).toEqual([
      "ALPHA: take this back",
    ]);
    release?.();
    await delay(1200);
    expect((await plan(id)).pauseReason).not.toBe("stopped");
    expect(requests.length).toBeGreaterThan(2);
  } finally {
    release?.();
  }
});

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
        expect((await plan(id))?.status).toBe("completed"),
      );
      await vi.waitFor(async () =>
        expect((await host.getThread(id)).metadata.status).toBe("idle"),
      );
      expect(returned).toBe(false);
      const count = requests.length;
      const saved = await plan(id);
      release?.();
      await vi.waitFor(() => expect(returned).toBe(true));
      await delay(800);
      expect(requests).toHaveLength(count);
      expect(await plan(id)).toEqual(saved);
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
      service.extensions.factories.push((pi) => {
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

it("taking back a preflight does not strand the original plan's queued continuation", async () => {
  let releaseInput!: () => void;
  let releaseModel!: () => void;
  let entered = false;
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
  service.extensions.factories.push((pi) => {
    pi.on("input", async (event) => {
      if (!event.text.includes("take back pending input")) return;
      entered = true;
      await inputGate;
    });
  });
  gate = async (_task, round) => {
    if (round === 2) await modelGate;
  };
  const host = await service.supervisor();
  const continuing = vi.spyOn(host, "continueTask");
  const {
    metadata: { id },
  } = await host.createThread();
  ids.set("ALPHA", id);
  await host.sendMessage(id, { content: "ALPHA: original goal" });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  const pending = host.sendMessage(id, {
    content: "ALPHA: take back pending input",
    streamingBehavior: "followUp",
  });
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    releaseModel();
    await vi.waitFor(() => expect(continuing).toHaveBeenCalled(), {
      timeout: 1200,
    });
    expect((await plan(id)).status).toBe("active");
    complete.add("ALPHA");
    expect((await host.clearQueue(id)).followUp).toEqual([
      "ALPHA: take back pending input",
    ]);
    await pending;
    expect(await continuing.mock.results[0]!.value).toBe(false);
    releaseInput();
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(2), {
      timeout: 1200,
    });
  } finally {
    continuing.mockRestore();
    release?.();
    await pending;
    await host.cancelRun(id);
  }
});

it("taking back startup restores a paused plan without authorizing continuation", async () => {
  let entered = false;
  let releaseOld!: () => void;
  const held = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  release = releaseOld;
  service.extensions.factories.push((pi) => {
    pi.on("before_agent_start", async (event) => {
      if (!event.prompt?.includes("withdraw resume")) return;
      entered = true;
      await held;
    });
  });
  const id = await start();
  const host = await service.supervisor();
  await host.cancelRun(id);
  const saved = await plan(id);
  const count = requests.length;
  const pending = host.sendMessage(id, { content: "ALPHA: withdraw resume" });
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    await host.clearQueue(id);
    await pending;
    expect(await plan(id)).toMatchObject({
      id: saved.id,
      status: "paused",
      pauseReason: "stopped",
      steps: saved.steps,
    });
    releaseOld();
    await delay(800);
    expect(requests).toHaveLength(count);
  } finally {
    release?.();
    await pending;
    await host.cancelRun(id);
  }
});

it("taking back auth preserves the original active plan across native replacement", async () => {
  const id = await start();
  const host = await service.supervisor();
  let entered = false;
  let returned = false;
  let releaseOld!: () => void;
  const held = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  release = releaseOld;
  const runtime = (service as any).modelRuntime;
  const configured = vi
    .spyOn(runtime, "hasConfiguredAuth")
    .mockReturnValueOnce(false);
  const checking = vi
    .spyOn(runtime, "checkAuth")
    .mockImplementationOnce(async () => {
      entered = true;
      await held;
      returned = true;
      return { apiKey: "fixture" };
    });
  const pending = host.sendMessage(id, {
    content: "ALPHA: withdrawn auth input",
  });
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    // Require multiple automatic runs on the replacement, not just one retry.
    gate = async (_task, round) => {
      if (round === 4) complete.add("ALPHA");
    };
    await host.clearQueue(id);
    await pending;
    await vi.waitFor(
      async () => expect((await plan(id)).status).toBe("completed"),
      { timeout: 2400 },
    );
    await vi.waitFor(async () =>
      expect((await host.getThread(id)).metadata.status).toBe("idle"),
    );
    expect(returned).toBe(false);
    const count = requests.length;
    releaseOld();
    await vi.waitFor(() => expect(returned).toBe(true));
    await delay(100);
    expect(requests).toHaveLength(count);
    expect(JSON.stringify((await host.getThread(id)).messages)).not.toContain(
      "withdrawn auth input",
    );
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
    service.extensions.factories.push((pi) => {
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

it.each(["stop", "archive"] as const)(
  "keeps %s effective while a taken-back startup transfers its plan",
  async (action) => {
    let releaseOld!: () => void;
    let releaseReplacement!: () => void;
    let entered = false;
    let returned = false;
    let replacing = false;
    let starts = 0;
    const oldGate = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    const replacementGate = new Promise<void>((resolve) => {
      releaseReplacement = resolve;
    });
    release = () => {
      releaseOld();
      releaseReplacement();
    };
    service.extensions.factories.unshift((pi) => {
      pi.on("session_start", async () => {
        if (++starts !== 2) return;
        replacing = true;
        await replacementGate;
      });
      pi.on("before_agent_start", async (event) => {
        if (!event.prompt?.includes("transfer pending startup")) return;
        entered = true;
        await oldGate;
        returned = true;
      });
    });
    const id = await start();
    const host = await service.supervisor();
    const saved = await plan(id);
    const count = requests.length;
    const pending = host.sendMessage(id, {
      content: "ALPHA: transfer pending startup",
    });
    let takingBack: Promise<unknown> | undefined;
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      takingBack = host.clearQueue(id);
      await vi.waitFor(() => expect(replacing).toBe(true));
      releaseOld();
      await vi.waitFor(() => expect(returned).toBe(true));
      await delay(100);
      if (action === "stop") await host.cancelRun(id);
      else await host.archiveThread(id);
      releaseReplacement();
      await Promise.all([pending, takingBack]);
      expect(await plan(id)).toMatchObject({
        id: saved.id,
        steps: saved.steps,
        status: "paused",
        pauseReason: "stopped",
      });
      expect((await host.getThread(id)).metadata.archived).toBe(
        action === "archive",
      );
      await delay(800);
      expect(requests).toHaveLength(count);
    } finally {
      release?.();
      await Promise.allSettled([pending, takingBack]);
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
      service.extensions.factories.push((pi) => {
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
        expect((await plan(id)).status).toBe("completed"),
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
    service.extensions.factories.push((pi) => {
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
