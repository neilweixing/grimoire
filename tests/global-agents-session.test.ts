import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { WorkspaceRegistry } from "../apps/grimoire-agent/src/workspaces/workspaces";
import { createAssistantMessageEventStream } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js";
import { assistantMessage } from "../apps/grimoire-agent/src/demo/demo";

let root: string;
let service: PiService | undefined;
let settings: SettingsStore;
let calls: { system: string }[];
let gate: (() => Promise<void>) | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "grimoire-global-agents-session-"));
  mkdirSync(join(root, "workspace"));
  writeFileSync(join(root, "workspace", "source.txt"), "Fixture source");
  settings = new SettingsStore(join(root, "providers.json"));
  calls = [];
  gate = undefined;
  service = undefined;
});
afterEach(async () => {
  await service?.dispose();
  service = undefined;
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function current() {
  if (!service) throw new Error("PiService fixture was not created.");
  return service;
}

function create(dataDir: string) {
  service = new PiService(settings, {
    workspace: join(root, "workspace"),
    dataDir,
    globalSkillRoot: join(root, "skills"),
    systemSkillRoot: join(root, "system-skills"),
  });
}

async function captureSystemPrompts() {
  const host = await current().supervisor();
  const runtime = (current() as any).modelRuntime;
  vi.spyOn(runtime, "streamSimple").mockImplementation((...args: any[]) => {
    const [model, context] = args;
    calls.push({
      system: context.messages
        .filter((message: any) => message.role === "system")
        .map((message: any) => message.content)
        .join("\n"),
    });
    const message = assistantMessage(model);
    const stream = createAssistantMessageEventStream();
    void (async () => {
      stream.push({ type: "start", partial: message });
      if (gate) await gate();
      message.content = [{ type: "text", text: "Finished." }];
      stream.push({ type: "done", reason: "stop", message });
      stream.end();
    })();
    return stream;
  });
  return host;
}

async function idle(
  host: Awaited<ReturnType<PiService["supervisor"]>>,
  id: string,
) {
  await vi.waitFor(
    async () => expect((await host.getThread(id)).metadata.status).toBe("idle"),
    { timeout: 4000 },
  );
}

it("injects the global AGENTS.md on the next turn and reloads after changes", async () => {
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  create(dataDir);
  const agents = join(dataDir, "AGENTS.md");
  writeFileSync(agents, "Global rule one");
  const host = await captureSystemPrompts();
  const { metadata } = await host.createThread();
  const id = metadata.id;
  await host.sendMessage(id, { content: "First request" });
  await idle(host, id);
  expect(calls.at(-1)?.system).toContain("Global rule one");
  expect(calls.at(-1)?.system).toContain("<project_instructions");

  writeFileSync(agents, "Global rule two");
  await current().prepareIntegrations(id);
  await host.sendMessage(id, { content: "Second request" });
  await idle(host, id);
  expect(calls.at(-1)?.system).toContain("Global rule two");
  expect(calls.at(-1)?.system).not.toContain("Global rule one");

  rmSync(agents);
  await current().prepareIntegrations(id);
  await host.sendMessage(id, { content: "Third request" });
  await idle(host, id);
  expect(calls.at(-1)?.system).not.toContain("Global rule two");
  expect(calls.at(-1)?.system).not.toContain("<project_instructions");
});

it("loads only the configured file and ignores project and parent instructions", async () => {
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  create(dataDir);
  writeFileSync(join(dataDir, "AGENTS.md"), "Initial global rule");
  writeFileSync(join(root, "workspace", "AGENTS.md"), "Project rule");
  writeFileSync(join(root, "AGENTS.md"), "Parent rule");
  const host = await captureSystemPrompts();
  const { metadata } = await host.createThread();
  const id = metadata.id;
  await host.sendMessage(id, { content: "One" });
  await idle(host, id);
  expect(calls.at(-1)?.system).toContain("Initial global rule");
  expect(calls.at(-1)?.system).not.toContain("Project rule");
  expect(calls.at(-1)?.system).not.toContain("Parent rule");
});

it("does not reload a running chat and applies the latest file on the next turn", async () => {
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  create(dataDir);
  const agents = join(dataDir, "AGENTS.md");
  writeFileSync(agents, "Before change");
  const host = await captureSystemPrompts();
  const { metadata } = await host.createThread();
  const id = metadata.id;
  let release!: () => void;
  gate = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  const send = host.sendMessage(id, { content: "Slow request" });
  await vi.waitFor(() =>
    expect((current() as any).sessionIntegrations.busy()).toBe(true),
  );
  const runningNative = (host as any).hosts.get(id).native;
  writeFileSync(agents, "After change");
  await current().prepareIntegrations(id);
  expect((host as any).hosts.get(id).native).toBe(runningNative);
  release();
  await send;
  await idle(host, id);
  expect(calls.at(-1)?.system).toContain("Before change");

  gate = undefined;
  await current().prepareIntegrations(id);
  await host.sendMessage(id, { content: "Next request" });
  await idle(host, id);
  expect(calls.at(-1)?.system).toContain("After change");
  expect(calls.at(-1)?.system).not.toContain("Before change");
});

it("applies edits on the next message through the HTTP route without manual reload", async () => {
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  create(dataDir);
  const agents = join(dataDir, "AGENTS.md");
  writeFileSync(agents, "Route rule one");
  const host = await captureSystemPrompts();
  const { metadata } = await host.createThread();
  const id = metadata.id;
  const routes = piRoutes(() => current());
  const send = async (content: string) => {
    const response = await routes.request(`/threads/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { content } }),
    });
    expect(response.status).toBe(204);
    await idle(host, id);
  };
  await send("First route request");
  expect(calls.at(-1)?.system).toContain("Route rule one");
  writeFileSync(agents, "Route rule two");
  await send("Second route request");
  expect(calls.at(-1)?.system).toContain("Route rule two");
  expect(calls.at(-1)?.system).not.toContain("Route rule one");
});

it("derives the shared file under the registry data directory for every project", async () => {
  const dataDir = join(root, "registry-data");
  const projectA = join(root, "project-a");
  const projectB = join(root, "project-b");
  mkdirSync(dataDir);
  mkdirSync(projectA);
  mkdirSync(projectB);
  writeFileSync(join(dataDir, "AGENTS.md"), "Shared registry rule");
  const registry = new WorkspaceRegistry(settings, {
    dataDir,
    workspace: projectA,
    systemSkillRoot: join(root, "system-skills"),
    globalSkillRoot: join(root, "skills"),
  });
  try {
    const first = registry.service("default");
    const second = registry.service(registry.add(projectB).id);
    expect((first as any).globalAgentsFile).toBe(join(dataDir, "AGENTS.md"));
    expect((second as any).globalAgentsFile).toBe(join(dataDir, "AGENTS.md"));
    for (const workspace of [first, second]) {
      await workspace.prepareIntegrations();
      const snapshot = await workspace.integrationSnapshot();
      expect(snapshot.diagnostics).toEqual([]);
    }
  } finally {
    await registry.dispose();
  }
});

it.skipIf(process.platform === "win32")(
  "reports ignored symlink files without blocking chat",
  async () => {
    const dataDir = join(root, "data");
    mkdirSync(dataDir);
    create(dataDir);
    const target = join(root, "target.md");
    writeFileSync(target, "Linked rule");
    symlinkSync(target, join(dataDir, "AGENTS.md"));
    const snapshot = await current().integrationSnapshot();
    expect(
      snapshot.diagnostics.some((issue) => /symlink/.test(issue.message)),
    ).toBe(true);
    const host = await captureSystemPrompts();
    const { metadata } = await host.createThread();
    const id = metadata.id;
    await host.sendMessage(id, { content: "Request" });
    await idle(host, id);
    expect(calls.at(-1)?.system).not.toContain("Linked rule");
  },
);
