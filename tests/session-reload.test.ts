import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PiClientEvent } from "@assistant-ui/react-pi";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let service: PiService;
let settings: SettingsStore;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-session-reload-"));
  const workspace = join(directory, "project");
  mkdirSync(workspace);
  settings = new SettingsStore(join(directory, "providers.json"));
  service = new PiService(settings, {
    workspace,
    dataDir: join(directory, "data"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "global"),
  });
});
afterEach(async () => {
  await service.dispose();
  rmSync(directory, { recursive: true, force: true });
});
const idle = async (id: string) => {
  const supervisor = await service.supervisor();
  await vi.waitFor(async () =>
    expect((await supervisor.getThread(id)).metadata.status).toBe("idle"),
  );
};

it("keeps one subscription and monotonic event sequences across repeated idle reloads", async () => {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  const events: PiClientEvent[] = [];
  const unsubscribe = supervisor.subscribe(metadata.id, (event) =>
    events.push(event),
  );
  try {
    await supervisor.sendMessage(metadata.id, { content: "First message" });
    await idle(metadata.id);
    for (let index = 0; index < 2; index++) {
      const before = events.at(-1)!.seq;
      await supervisor.reloadThread(metadata.id);
      await vi.waitFor(() =>
        expect(events.at(-1)!.seq).toBeGreaterThan(before),
      );
      await supervisor.sendMessage(metadata.id, {
        content: `Message after reload ${index}`,
      });
      await idle(metadata.id);
    }
    expect(events.some((event) => event.type === "error")).toBe(false);
    expect(events.map((event) => event.seq)).toEqual(
      events.map((event) => event.seq).sort((a, b) => a - b),
    );
    const snapshot = await supervisor.getThread(metadata.id);
    expect(snapshot.metadata.id).toBe(metadata.id);
    expect(
      snapshot.messages.filter((message) => message.role === "user"),
    ).toHaveLength(3);
    expect(snapshot.seq).toBeGreaterThanOrEqual(events.at(-1)!.seq);
  } finally {
    unsubscribe();
  }
});

it("reloads an empty chat without losing its ID or inventing a user message", async () => {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await supervisor.reloadThread(metadata.id);
  expect(
    (await supervisor.getThread(metadata.id)).messages.filter(
      (message) => message.role === "user",
    ),
  ).toEqual([]);
  await supervisor.sendMessage(metadata.id, { content: "First real message" });
  await idle(metadata.id);
  expect((await supervisor.listThreads()).map((thread) => thread.id)).toEqual([
    metadata.id,
  ]);
  expect(
    (await supervisor.getThread(metadata.id)).messages.filter(
      (message) => message.role === "user",
    ),
  ).toHaveLength(1);
});

it("applies Max through Pi's public action without sending a model request", async () => {
  settings.save(
    {
      name: "Max fixture",
      kind: "openai-compatible",
      model: "max-fixture",
      modelOverrides: { "max-fixture": { thinkingLevels: ["off", "max"] } },
    },
    "fixture",
  );
  settings.activate("fixture");
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await service.setThinking(metadata.id, "max");
  const snapshot = await supervisor.getThread(metadata.id);
  expect(snapshot.metadata.config?.thinkingLevel).toBe("max");
  expect(
    snapshot.messages.filter((message) => message.role === "user"),
  ).toEqual([]);
});

it("retains a chat's thinking level across reload and cold reopen", async () => {
  const server = createServer(async (request, response) => {
    for await (const _chunk of request) void _chunk;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const base = {
      id: "fixture-1",
      object: "chat.completion.chunk",
      created: 1,
      model: "thinking-fixture",
    };
    response.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] })}\n\n`,
    );
    response.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
    );
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    settings.save(
      {
        name: "Thinking fixture",
        kind: "openai-compatible",
        model: "thinking-fixture",
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        apiKey: "fixture-only",
        modelOverrides: {
          "thinking-fixture": {
            thinkingLevels: ["off", "low", "high", "max"],
          },
        },
      },
      "fixture",
    );
    settings.activate("fixture");
    const supervisor = await service.supervisor();
    const { metadata } = await supervisor.createThread();
    await service.setThinking(metadata.id, "high");
    await supervisor.reloadThread(metadata.id);
    expect(
      (await supervisor.getThread(metadata.id)).metadata.config?.thinkingLevel,
    ).toBe("high");

    await supervisor.sendMessage(metadata.id, { content: "Remember high" });
    await idle(metadata.id);
    await supervisor.reloadThread(metadata.id);
    expect(
      (await supervisor.getThread(metadata.id)).metadata.config?.thinkingLevel,
    ).toBe("high");

    await service.dispose();
    service = new PiService(settings, {
      workspace: join(directory, "project"),
      dataDir: join(directory, "data"),
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "global"),
    });
    const reopened = await service.supervisor();
    const events: PiClientEvent[] = [];
    const unsubscribe = reopened.subscribe(metadata.id, (event) =>
      events.push(event),
    );
    try {
      await vi.waitFor(() =>
        expect(events.some((event) => event.type === "snapshot")).toBe(true),
      );
      expect(
        (await reopened.getThread(metadata.id)).metadata.config?.thinkingLevel,
      ).toBe("high");
    } finally {
      unsubscribe();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("reloads one idle chat without cancelling another chat's active run", async () => {
  const supervisor = await service.supervisor();
  const first = await supervisor.createThread();
  const second = await supervisor.createThread();
  await supervisor.sendMessage(second.metadata.id, { content: "Keep running" });
  await vi.waitFor(async () =>
    expect(
      (await supervisor.getThread(second.metadata.id)).metadata.status,
    ).toBe("running"),
  );
  await vi.waitFor(async () =>
    expect(
      (await supervisor.listThreads()).find(
        (thread) => thread.id === second.metadata.id,
      )?.status,
    ).toBe("running"),
  );
  await supervisor.reloadThread(first.metadata.id);
  await idle(second.metadata.id);
  const result = await supervisor.getThread(second.metadata.id);
  expect(result.lastError).toBeUndefined();
  expect(
    result.messages.filter((message) => message.role === "assistant").at(-1),
  ).toMatchObject({ stopReason: "stop" });
});
