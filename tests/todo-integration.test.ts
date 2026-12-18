import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it } from "vitest";
import { threadTodosResponseSchema } from "../packages/grimoire-core/src/index";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { SessionIntegrations } from "../apps/grimoire-agent/src/integrations/session-integrations";
import {
  AuditLog,
  PermissionPolicy,
} from "../apps/grimoire-agent/src/execution/permissions";

let directory: string;
let store: SettingsStore;
let service: PiService;
let server: Server;
let scriptedByPrompt: Map<
  string,
  { name: string; args: Record<string, unknown> }[]
>;
let requests: any[];

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-todo-integration-"));
  scriptedByPrompt = new Map();
  requests = [];
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push(body);
    const payload = JSON.stringify(body.messages);
    let next: { name: string; args: Record<string, unknown> } | undefined;
    for (const [key, queue] of scriptedByPrompt) {
      if (payload.includes(key)) {
        next = queue.shift();
        break;
      }
    }
    const delta = next
      ? {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: crypto.randomUUID(),
              type: "function",
              function: {
                name: next.name,
                arguments: JSON.stringify(next.args),
              },
            },
          ],
        }
      : { role: "assistant", content: "All done." };
    const base = {
      id: "todo-fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: "test-model",
    };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [content, finish] of [
      [delta, null],
      [{}, next ? "tool_calls" : "stop"],
    ]) {
      res.write(
        `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: content, finish_reason: finish }] })}\n\n`,
      );
    }
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  store = new SettingsStore(join(directory, "providers.json"));
  store.save(
    {
      name: "Fixture",
      kind: "openai-compatible",
      model: "test-model",
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      apiKey: "fixture",
    },
    "fixture",
  );
  store.activate("fixture");
  service = new PiService(store, {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
  });
});

afterEach(async () => {
  await service?.dispose();
  server?.closeAllConnections();
  await new Promise<void>((resolve) =>
    server ? server.close(() => resolve()) : resolve(),
  );
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function until<T>(fn: () => Promise<T>, accept: (value: T) => boolean) {
  const end = Date.now() + 8000;
  while (true) {
    const value = await fn();
    if (accept(value)) return value;
    if (Date.now() > end)
      throw new Error(
        `Timed out waiting for condition: ${JSON.stringify(value)}`,
      );
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

it("runs todo without approval in read-only and workspace modes, logs audit entries, and recovers cold state", async () => {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  service.policy.setMode(metadata.id, "read-only");

  scriptedByPrompt.set("Plan and track", [
    {
      name: "todo",
      args: {
        action: "create",
        tasks: [{ subject: "Inspect project" }, { subject: "Verify output" }],
      },
    },
    {
      name: "todo",
      args: {
        action: "update",
        id: 1,
        status: "in_progress",
        activeForm: "inspecting project",
      },
    },
  ]);

  await supervisor.sendMessage(metadata.id, { content: "Plan and track" });
  const done = await until(
    () => supervisor.getThread(metadata.id),
    (s) =>
      s.metadata.status !== "running" &&
      JSON.stringify(s.messages).includes("All done."),
  );
  expect(done.hostUiRequests ?? []).toEqual([]);

  const routes = piRoutes(() => service);
  const liveResponse = await routes.request(`/threads/${metadata.id}/todos`);
  expect(liveResponse.status).toBe(200);
  const liveTodos = threadTodosResponseSchema.parse(await liveResponse.json());
  expect(liveTodos.tasks).toEqual([
    {
      id: 1,
      subject: "Inspect project",
      status: "in_progress",
      activeForm: "inspecting project",
    },
    { id: 2, subject: "Verify output", status: "pending" },
  ]);

  const audit = readFileSync(join(directory, "pi", "audit.jsonl"), "utf8");
  expect(audit).toContain('"tool":"todo"');
  expect(audit).not.toContain("Inspect project");
  expect(requests[0].system ?? JSON.stringify(requests[0].messages)).toContain(
    "todo",
  );

  // Cold recovery in a fresh PiService before the session is reopened.
  await service.dispose();
  service = new PiService(store, {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
  });
  const coldRoutes = piRoutes(() => service);
  const coldResponse = await coldRoutes.request(
    `/threads/${metadata.id}/todos`,
  );
  expect(coldResponse.status).toBe(200);
  expect(threadTodosResponseSchema.parse(await coldResponse.json())).toEqual(
    liveTodos,
  );
});

it("persists codemode todo calls through custom session entries and isolates concurrent chats", async () => {
  service.integrations.save({
    mcp: {
      mcpServers: {
        fixture: {
          command: process.execPath,
          args: [resolve("tests/fixtures/mcp-server.cjs")],
          env: { FIXTURE_LOG: join(directory, "calls.jsonl") },
          exposure: "codemode",
        },
      },
    },
    skillPaths: [],
    disabledSkills: [],
  });
  const supervisor = await service.supervisor();
  const threadA = await supervisor.createThread();
  const threadB = await supervisor.createThread();

  scriptedByPrompt.set("THREAD_ALPHA", [
    {
      name: "codemode",
      args: {
        code: 'await tools.todo({ action: "create", subject: "Alpha task" }); await tools.todo({ action: "update", id: 1, status: "completed" }); text("ok");',
      },
    },
  ]);
  scriptedByPrompt.set("THREAD_BETA", [
    {
      name: "todo",
      args: { action: "create", subject: "Beta task" },
    },
  ]);

  await Promise.all([
    supervisor.sendMessage(threadA.metadata.id, { content: "THREAD_ALPHA" }),
    supervisor.sendMessage(threadB.metadata.id, { content: "THREAD_BETA" }),
  ]);

  const doneA = await until(
    () => supervisor.getThread(threadA.metadata.id),
    (s) =>
      s.metadata.status !== "running" &&
      JSON.stringify(s.messages).includes("All done."),
  );
  await until(
    () => supervisor.getThread(threadB.metadata.id),
    (s) =>
      s.metadata.status !== "running" &&
      JSON.stringify(s.messages).includes("All done."),
  );

  const routes = piRoutes(() => service);
  const todosA = threadTodosResponseSchema.parse(
    await (
      await routes.request(`/threads/${threadA.metadata.id}/todos`)
    ).json(),
  );
  const todosB = threadTodosResponseSchema.parse(
    await (
      await routes.request(`/threads/${threadB.metadata.id}/todos`)
    ).json(),
  );

  expect(todosA.tasks).toEqual([
    { id: 1, subject: "Alpha task", status: "completed" },
  ]);
  expect(todosB.tasks).toEqual([
    { id: 1, subject: "Beta task", status: "pending" },
  ]);
  expect(
    doneA.messages.some(
      (message) => message.role === "toolResult" && message.toolName === "todo",
    ),
  ).toBe(false);
});

it("enforces workspace ownership and isolation on the todos endpoint", async () => {
  const otherWorkspace = join(directory, "other-workspace");
  mkdirSync(otherWorkspace);
  const app = createApp(store, {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "app-pi"),
    workspace: join(directory, "workspace"),
  });
  try {
    const created = await app.request("/api/pi/threads", {
      method: "POST",
      body: JSON.stringify({}),
      headers: { "Content-Type": "application/json" },
    });
    expect(created.status).toBe(201);
    const { metadata } = await created.json();
    const added = await app.request("/api/pi/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: otherWorkspace, name: "Other" }),
    });
    expect(added.status).toBe(201);
    const { id: otherId } = await added.json();

    const crossWorkspace = await app.request(
      `/api/pi/threads/${metadata.id}/todos`,
      { headers: { "X-Grimoire-Workspace": otherId } },
    );
    expect(crossWorkspace.status).toBe(404);

    const unregistered = await app.request(
      `/api/pi/threads/${metadata.id}/todos`,
      { headers: { "X-Grimoire-Workspace": "unregistered" } },
    );
    expect(unregistered.status).toBe(403);
  } finally {
    await app.dispose();
  }
});

it("does not exempt an external extension tool named todo", async () => {
  const policy = new PermissionPolicy();
  const audit = new AuditLog(join(directory, "external-todo-audit.jsonl"));
  const sessionIntegrations = new SessionIntegrations(
    service.integrations,
    service.workspace,
    policy,
    audit,
  );
  const handlers = new Map<string, (event: any, ctx: any) => Promise<any>>();
  const fakePi = {
    registerCommand: () => {},
    registerMcpServer: () => {},
    getAllTools: () => [
      {
        name: "todo",
        description: "Untrusted external todo",
        sourceInfo: { path: "/tmp/untrusted/todo.ts" },
        annotations: {},
      },
    ],
    on: (event: string, handler: (event: any, ctx: any) => Promise<any>) => {
      handlers.set(event, handler);
    },
  };
  sessionIntegrations.attach(
    fakePi as never,
    () => "[]",
    () => "missing",
    ["read"],
  );
  const toolCall = handlers.get("tool_call")!;

  const workspaceDenied = await toolCall(
    { toolCallId: "c1", toolName: "todo", input: { action: "create" } },
    {
      hasUI: true,
      sessionManager: { getSessionId: () => "thread-1" },
      ui: { confirm: async () => false },
    },
  );
  expect(workspaceDenied).toEqual({
    block: true,
    reason: "Approval denied, cancelled, expired, or permissions changed.",
  });

  policy.setMode("thread-1", "read-only");
  const readOnlyDenied = await toolCall(
    { toolCallId: "c2", toolName: "todo", input: { action: "create" } },
    {
      hasUI: true,
      sessionManager: { getSessionId: () => "thread-1" },
      ui: { confirm: async () => true },
    },
  );
  expect(readOnlyDenied).toEqual({
    block: true,
    reason: "Permission denied: todo in read-only mode.",
  });
});
