import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let service: PiService;
let settings: SettingsStore;
let server: ReturnType<typeof createServer>;
let release: (() => void) | undefined;
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-lifecycle-baseline-"));
  mkdirSync(join(directory, "project"));
  writeFileSync(join(directory, "project", "source.txt"), "Baseline source");
  server = createServer(async (request, response) => {
    let payload = "";
    for await (const chunk of request) payload += chunk;
    const body = JSON.parse(payload);
    const gated = JSON.stringify(body.messages).includes("recovered draft");
    if (gated) await new Promise<void>((resolve) => (release = resolve));
    if (response.destroyed) return;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const chunk = {
      id: "baseline-fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: body.model,
    };
    for (const value of [
      {
        ...chunk,
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: "Fixture reply." },
            finish_reason: null,
          },
        ],
      },
      {
        ...chunk,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      },
    ])
      response.write(`data: ${JSON.stringify(value)}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  settings = new SettingsStore(join(directory, "providers.json"));
  settings.save(
    {
      name: "Baseline fixture",
      kind: "openai-compatible",
      apiKey: "fixture-only",
      model: "fixture-model",
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    },
    "fixture",
  );
  settings.activate("fixture");
  service = new PiService(settings, {
    workspace: join(directory, "project"),
    dataDir: join(directory, "data"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "empty-skills"),
  });
});
afterEach(async () => {
  release?.();
  release = undefined;
  await service.dispose();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(directory, { recursive: true, force: true });
});

it("keeps a recovered queue across a failed host rebuild and returns it on retry", async () => {
  let entered = false;
  let held!: () => void;
  const gate = new Promise<void>((resolve) => {
    held = resolve;
  });
  service.extensionFactories.push((pi) => {
    pi.on("before_agent_start", async (event) => {
      if (!event.prompt?.includes("recovered draft")) return;
      entered = true;
      await gate;
    });
  });
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  const pending = host.sendMessage(metadata.id, {
    content: "recovered draft",
  });
  let reload: ReturnType<typeof vi.spyOn> | undefined;
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    reload = vi
      .spyOn(service.integrations.nativeSettings, "reload")
      .mockRejectedValueOnce(new Error("Transient rebuild failure"));
    await expect(host.clearQueue(metadata.id)).rejects.toThrow(
      "Transient rebuild failure",
    );
    await pending;
    expect(await host.clearQueue(metadata.id)).toEqual({
      steering: [],
      followUp: ["recovered draft"],
    });
    expect(await host.clearQueue(metadata.id)).toEqual({
      steering: [],
      followUp: [],
    });
  } finally {
    reload?.mockRestore();
    held();
    await pending;
    await host.cancelRun(metadata.id);
  }
});

it("keeps a new unpersisted chat controllable through rename and reload", async () => {
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  expect((await host.getThread(metadata.id)).metadata.status).toBe("idle");
  await host.renameThread(metadata.id, "Renamed before persistence");
  await host.setThinkingLevel(metadata.id, "off");
  await host.reloadThread(metadata.id);
  const reloaded = await host.getThread(metadata.id);
  expect(reloaded.metadata.title).toBe("Renamed before persistence");
  expect(reloaded.metadata.status).toBe("idle");
  expect(host.hostMetrics().liveHosts).toBe(1);
  await host.deleteThread(metadata.id);
  expect(host.hostMetrics().liveHosts).toBe(0);
});

it("keeps create, rename, archive and delete visible in listThreads", async () => {
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  // An unpersisted chat has no session file entry until its first message.
  expect(
    (await host.listThreads()).some((thread) => thread.id === metadata.id),
  ).toBe(false);
  await host.sendMessage(metadata.id, { content: "persist this chat" });
  await vi.waitFor(async () =>
    expect((await host.getThread(metadata.id)).metadata.status).toBe("idle"),
  );
  expect(
    (await host.listThreads()).some((thread) => thread.id === metadata.id),
  ).toBe(true);
  await host.renameThread(metadata.id, "Cross-host title");
  expect(
    (await host.listThreads()).find((thread) => thread.id === metadata.id)
      ?.title,
  ).toBe("Cross-host title");
  await host.archiveThread(metadata.id);
  expect(
    (await host.listThreads()).some((thread) => thread.id === metadata.id),
  ).toBe(false);
  expect(
    (await host.listThreads({ includeArchived: true })).find(
      (thread) => thread.id === metadata.id,
    )?.archived,
  ).toBe(true);
  await host.unarchiveThread(metadata.id);
  expect(
    (await host.listThreads()).some((thread) => thread.id === metadata.id),
  ).toBe(true);
  await host.deleteThread(metadata.id);
  expect(
    (await host.listThreads({ includeArchived: true })).some(
      (thread) => thread.id === metadata.id,
    ),
  ).toBe(false);
});
