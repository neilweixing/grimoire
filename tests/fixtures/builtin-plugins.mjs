import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";

const root = process.argv[2];
const home = join(root, "home");
const profile = join(home, ".grimoire");
mkdirSync(home, { recursive: true });
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.GRIMOIRE_DESKTOP_DATA = profile;
process.env.XDG_CONFIG_HOME = join(root, "external-config");
process.env.PI_MEMORY_EXIT_SUMMARY = "0";
process.env.PI_MEMORY_QMD_UPDATE = "off";
// A qmd executable elsewhere on the developer machine must not run in this fixture.
process.env.PATH = join(root, "empty-bin");
await import("../../apps/grimoire-agent/src/plugin-environment.ts");
const { WorkspaceRegistry } =
  await import("../../apps/grimoire-agent/src/workspaces/workspaces.ts");
const { SettingsStore } =
  await import("../../apps/grimoire-agent/src/providers/settings.ts");
assert.equal(process.env.XDG_CONFIG_HOME, join(root, "external-config"));
const agentDir = join(profile, "agent");
mkdirSync(agentDir, { recursive: true });
writeFileSync(
  join(agentDir, "web-search.json"),
  JSON.stringify({
    // The fixture explicitly permits only its local HTTP server; application defaults remain unchanged.
    ssrf: { allowRanges: ["127.0.0.1/32"] },
    toolActivation: "eager",
    githubClone: { enabled: false, clonePath: join(root, "outside") },
    tools: { webSearch: { enabled: false } },
  }),
);
writeFileSync(
  join(agentDir, "grimoire-plugins.json"),
  JSON.stringify({ memory: true, "web-access": true }),
);
const memory = join(agentDir, "memory");
mkdirSync(memory, { recursive: true });
writeFileSync(
  join(memory, "MEMORY.md"),
  "Unique builtin memory context fixture.",
);
let calls = [];
const messages = [];
let holding;
let release;
const gate = new Promise((resolve) => {
  release = resolve;
});
const server = createServer(async (req, res) => {
  if (req.url === "/page") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(
      "<html><body><article><h1>Fixture page</h1><p>Local web content fixture.</p></article></body></html>",
    );
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (body.tools?.length) {
    messages.push(body.messages);
    if (holding) await gate;
  }
  const next = body.tools?.length ? calls.shift() : undefined;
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
    : {
        role: "assistant",
        content: body.tools?.length
          ? "Fixture complete."
          : '{"title":"Fixture"}',
      };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const base = {
    id: "fixture",
    object: "chat.completion.chunk",
    created: 1,
    model: "fixture",
  };
  for (const [value, finish] of [
    [delta, null],
    [{}, next ? "tool_calls" : "stop"],
  ]) {
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`,
    );
  }
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const settings = new SettingsStore(join(profile, "config", "providers.json"));
settings.save(
  {
    name: "Fixture",
    kind: "openai-compatible",
    model: "fixture",
    baseUrl: `${baseUrl}/v1`,
    apiKey: "fixture",
  },
  "fixture",
);
settings.activate("fixture");
const registry = new WorkspaceRegistry(settings, {
  integrationDir: agentDir,
  dataDir: join(profile, "runtime"),
  workspace: join(root, "workspace"),
  globalSkillRoot: join(home, ".agents"),
  systemSkillRoot: join(profile, "skills", ".system"),
  allowFullAccess: true,
});
const service = registry.service();
if (process.argv[3] === "online") {
  await service.integrations.plugins.install("memory");
  await service.integrations.plugins.install("web-access");
} else {
  const requireAgent = createRequire(
    new URL("../../apps/grimoire-agent/package.json", import.meta.url),
  );
  const packages = join(agentDir, "npm", "node_modules");
  mkdirSync(packages, { recursive: true });
  for (const name of ["pi-memory", "pi-web-access"])
    symlinkSync(
      dirname(requireAgent.resolve(name + "/package.json")),
      join(packages, name),
      "junction",
    );
}
async function waitFor(check) {
  const end = Date.now() + 15000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("Built-in plugin fixture timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
try {
  const host = await service.supervisor();
  if (process.argv[3] === "invalid-config") {
    const path = join(agentDir, "web-search.json");
    const original = readFileSync(path, "utf8");
    const invalid = '{"apiKey":"private-fixture",';
    writeFileSync(path, invalid);
    const first = await host.createThread();
    const second = await host.createThread();
    const broken = await registry.integrationSnapshot();
    assert.ok(broken.tools.some((tool) => tool.name === "memory_write"));
    assert.ok(!broken.tools.some((tool) => tool.name === "fetch_content"));
    assert.ok(
      broken.diagnostics.some(
        (issue) => issue.path === path && issue.message.includes("Web access"),
      ),
    );
    assert.ok(!JSON.stringify(broken.diagnostics).includes("private-fixture"));
    assert.equal(readFileSync(path, "utf8"), invalid);
    await host.reloadThread(first.metadata.id);
    assert.equal(
      (await host.getThread(second.metadata.id)).metadata.status,
      "idle",
    );
    writeFileSync(path, original);
    const repaired = await registry.changeIntegrations(() => {});
    assert.ok(repaired.tools.some((tool) => tool.name === "memory_write"));
    assert.ok(repaired.tools.some((tool) => tool.name === "fetch_content"));
    assert.deepEqual(repaired.diagnostics, []);
  }
  const { metadata } = await host.createThread();
  const id = metadata.id;
  const sibling = await host.createThread();
  // Installing and enabling Memory authorizes its own storage in every chat mode.
  for (const mode of ["workspace", "read-only"]) {
    service.policy.setMode(id, mode);
    calls = [
      { name: "scratchpad", args: { action: "add", text: `Remember ${mode}` } },
      { name: "memory_read", args: { target: "scratchpad" } },
      {
        name: "memory_write",
        args: { target: "long_term", content: `Approval fixture ${mode}` },
      },
      { name: "memory_status", args: {} },
      { name: "memory_search", args: { query: "fixture" } },
      { name: "memory_forget", args: { match: `Approval fixture ${mode}` } },
    ];
    await host.sendMessage(id, { content: `Use Memory in ${mode} mode` });
    await waitFor(async () => {
      const snapshot = await host.getThread(id);
      assert.equal(snapshot.hostUiRequests?.length ?? 0, 0);
      return snapshot.metadata.status !== "running";
    });
    assert.ok(
      readFileSync(join(memory, "SCRATCHPAD.md"), "utf8").includes(
        `Remember ${mode}`,
      ),
    );
    assert.ok(
      !readFileSync(join(memory, "MEMORY.md"), "utf8").includes(
        `Approval fixture ${mode}`,
      ),
    );
    const records = readdirSync(join(memory, "recovery")).map((file) =>
      JSON.parse(readFileSync(join(memory, "recovery", file), "utf8")),
    );
    const recovery = records.find((record) =>
      record.removedContent.some((entry) =>
        entry.includes(`Approval fixture ${mode}`),
      ),
    );
    assert.ok(recovery);
    calls = [{ name: "memory_restore", args: { recoveryId: recovery.id } }];
    await host.sendMessage(id, { content: "Restore the fixture memory" });
    await waitFor(async () => {
      const snapshot = await host.getThread(id);
      assert.equal(snapshot.hostUiRequests?.length ?? 0, 0);
      return snapshot.metadata.status !== "running";
    });
    assert.ok(
      readFileSync(join(memory, "MEMORY.md"), "utf8").includes(
        `Approval fixture ${mode}`,
      ),
    );
  }
  // Web access remains subject to the existing external-tool approval policy.
  service.policy.setMode(id, "workspace");
  calls = [
    { name: "fetch_content", args: { url: `${baseUrl}/page`, mode: "raw" } },
  ];
  await host.sendMessage(id, { content: "Fetch with approval" });
  await waitFor(async () => (await host.getThread(id)).hostUiRequests?.length);
  const pending = (await host.getThread(id)).hostUiRequests[0];
  assert.ok(JSON.stringify(pending).includes("fetch_content"));
  await host.respondToHostUiRequest(id, {
    requestId: pending.id,
    confirmed: true,
  });
  await waitFor(
    async () => (await host.getThread(id)).metadata.status !== "running",
  );
  service.policy.setMode(id, "full", true);
  const enabled = await service.integrationSnapshot();
  assert.ok(enabled.tools.some((tool) => tool.name === "memory_write"));
  assert.ok(enabled.tools.some((tool) => tool.name === "fetch_content"));
  assert.deepEqual(enabled.diagnostics, []);
  calls = [
    {
      name: "memory_write",
      args: {
        target: "long_term",
        content: "Written through native Pi fixture",
        mode: "append",
      },
    },
    { name: "fetch_content", args: { url: `${baseUrl}/page`, mode: "raw" } },
  ];
  await host.sendMessage(id, { content: "Write memory and fetch fixture" });
  await waitFor(
    async () => (await host.getThread(id)).metadata.status !== "running",
  );
  const result = await host.getThread(id);
  const transcript = JSON.stringify(result.messages);
  assert.ok(
    transcript.includes("Local web content fixture."),
    "Native fetch_content must return the local fixture page",
  );
  assert.ok(
    readFileSync(join(memory, "MEMORY.md"), "utf8").includes(
      "Written through native Pi fixture",
    ),
  );
  assert.ok(
    JSON.stringify(messages[0]).includes(
      "Unique builtin memory context fixture.",
    ),
  );
  const config = JSON.parse(
    readFileSync(join(agentDir, "web-search.json"), "utf8"),
  );
  assert.equal(
    config.githubClone.clonePath,
    join(agentDir, "pi-web-access", "github-repos"),
  );
  assert.equal(config.githubClone.enabled, false);
  assert.equal(config.toolActivation, "eager");
  const cache = join(agentDir, "pi-web-access", "cache", "web-search-cache");
  assert.ok(
    existsSync(cache) && readdirSync(cache).length > 0,
    "Fetched content must be cached inside the profile",
  );

  // A live run finishes normally; all native hooks and tools disappear on reload.
  holding = true;
  const count = messages.length;
  await host.sendMessage(id, { content: "Hold this native request" });
  await waitFor(() => messages.length > count);
  await assert.rejects(
    registry.changeIntegrations(
      () => service.integrations.plugins.install("memory"),
      true,
    ),
    /Wait for running tasks/,
  );
  await service.changeIntegrations(() => {
    service.integrations.plugins.set("memory", false);
    service.integrations.plugins.set("web-access", false);
  });
  assert.equal((await host.getThread(id)).metadata.status, "running");
  assert.equal(
    (await host.getThread(sibling.metadata.id)).metadata.status,
    "idle",
  );
  assert.equal((await service.integrationSnapshot()).pendingReloads, 1);
  release();
  await waitFor(
    async () => (await host.getThread(id)).metadata.status !== "running",
  );
  holding = false;
  await service.prepareIntegrations(id);
  const disabled = await service.integrationSnapshot();
  assert.ok(
    !disabled.tools.some(
      (tool) => tool.name === "memory_write" || tool.name === "fetch_content",
    ),
  );
  await host.sendMessage(id, { content: "Next turn after disabling" });
  await waitFor(
    async () => (await host.getThread(id)).metadata.status !== "running",
  );
  // Old injected context remains in history; the new system message must omit it.
  const latest = messages.at(-1).filter((message) => message.role === "system");
  assert.ok(
    !JSON.stringify(latest).includes("Unique builtin memory context fixture."),
  );
  const another = await host.createThread();
  assert.ok(another.metadata.id !== id);
  assert.equal((await service.integrationSnapshot()).pendingReloads, 0);
  assert.equal(existsSync(join(home, ".pi")), false);
  assert.equal(existsSync(join(root, "workspace", ".pi")), false);
  console.log(
    JSON.stringify({
      verified: true,
      plugins: disabled.plugins,
      home,
      profile,
      cache,
    }),
  );
} finally {
  release();
  await registry.dispose();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
