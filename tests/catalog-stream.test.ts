import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let server: ReturnType<typeof createServer>;
let settings: SettingsStore;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-catalog-stream-"));
  for (const name of ["project-a", "project-b"]) {
    mkdirSync(join(directory, name));
    writeFileSync(join(directory, name, "README.md"), name);
  }
  server = createServer(async (request, response) => {
    let payload = "";
    for await (const chunk of request) payload += chunk;
    const body = JSON.parse(payload);
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const base = {
      id: "stream-fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: body.model,
    };
    for (const value of [
      {
        ...base,
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: "Done." },
            finish_reason: null,
          },
        ],
      },
      { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ])
      response.write(`data: ${JSON.stringify(value)}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  settings = new SettingsStore(join(directory, "providers.json"));
  settings.save(
    {
      name: "Stream fixture",
      kind: "openai-compatible",
      apiKey: "fixture-only",
      model: "fixture-model",
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    },
    "fixture",
  );
  settings.activate("fixture");
  app = createApp(settings, {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project-a"),
    globalSkillRoot: join(directory, "global"),
    systemSkillRoot: join(directory, "system"),
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.dispose();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(directory, { recursive: true, force: true });
});

async function readEvents(
  count: number,
  until?: (events: any[]) => boolean,
  options: { afterSnapshot?: () => Promise<void>; timeoutMs?: number } = {},
) {
  const events: any[] = [];
  const response = await app.request("/api/pi/catalog/events");
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    // Node's in-memory app.request does not forward request aborts to SSE.
    void reader.cancel().catch(() => undefined);
  }, options.timeoutMs ?? 10_000);
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (until ? !until(events) : events.length < count) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of frame.split("\n")) {
          if (!line.startsWith("data: ")) continue;
          events.push(JSON.parse(line.slice(6)));
          if (events.length === 1) {
            expect(events[0].type).toBe("snapshot");
            // Receipt of the snapshot confirms the live subscription is ready.
            await options.afterSnapshot?.();
          }
        }
      }
      if (until?.(events)) break;
    }
    if (timedOut) throw new Error("Timed out waiting for catalog events.");
  } finally {
    clearTimeout(timeout);
    await reader.cancel().catch(() => undefined);
  }
  return events;
}

it.each([0, 100])(
  "sends an authoritative snapshot first and coalesces writes (subscription delay: %ims)",
  async (subscriptionDelay) => {
    const request = app.request.bind(app);
    vi.spyOn(app, "request").mockImplementation(async (...args) => {
      if (args[0] === "/api/pi/catalog/events" && subscriptionDelay)
        await new Promise((resolve) => setTimeout(resolve, subscriptionDelay));
      return request(...args);
    });
    const workspaces = await app
      .request("/api/pi/workspaces")
      .then((response) => response.json());
    const first = workspaces[0];
    let created!: { metadata: { id: string } };
    const events = await readEvents(
      99,
      (events) =>
        events.some(
          (event) =>
            event.type === "thread-upserted" &&
            event.thread.title === "Renamed stream chat",
        ),
      {
        afterSnapshot: async () => {
          created = await app
            .request("/api/pi/threads", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Accept-Language": "en",
                "X-Grimoire-Workspace": first.id,
              },
              body: JSON.stringify({
                title: "Stream chat",
                initialMessage: { content: "Hello" },
              }),
            })
            .then((response) => response.json());
          await vi.waitFor(
            async () => {
              const snapshot = await app
                .request(`/api/pi/threads/${created.metadata.id}`, {
                  headers: { "X-Grimoire-Workspace": first.id },
                })
                .then((response) => response.json());
              expect(snapshot.metadata.status).not.toBe("running");
            },
            { timeout: 10_000 },
          );
          await app.request(`/api/pi/threads/${created.metadata.id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "X-Grimoire-Workspace": first.id,
            },
            body: JSON.stringify({ title: "Renamed stream chat" }),
          });
        },
      },
    );
    expect(events[0].type).toBe("snapshot");
    expect(events[0].version).toBeGreaterThan(0);
    const versions = events.map((event) => event.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
    for (let index = 1; index < events.length; index++)
      expect(events[index].version).toBe(events[index - 1].version + 1);
    const createdEvent = events.find(
      (event) =>
        event.type === "thread-upserted" &&
        event.thread.id === created.metadata.id,
    );
    expect(createdEvent).toBeDefined();
    expect(
      events.some(
        (event) =>
          event.type === "thread-upserted" &&
          event.thread.id === created.metadata.id &&
          event.thread.title === "Renamed stream chat",
      ),
    ).toBe(true);
    // Archive removes the thread; no intermediate polling events are emitted.
    const removal = await readEvents(
      99,
      (events) =>
        events.some(
          (event) =>
            event.type === "thread-removed" &&
            event.threadId === created.metadata.id,
        ),
      {
        afterSnapshot: async () => {
          await app.request(`/api/pi/threads/${created.metadata.id}/archive`, {
            method: "POST",
            headers: { "X-Grimoire-Workspace": first.id },
          });
        },
      },
    );
    for (let index = 1; index < removal.length; index++)
      expect(removal[index].version).toBe(removal[index - 1].version + 1);
    expect(
      removal.find(
        (event) =>
          event.type === "thread-removed" &&
          event.threadId === created.metadata.id,
      ),
    ).toBeDefined();
  },
  15_000,
);

it("cancels a quiet event stream when the read deadline expires", async () => {
  await expect(readEvents(2, undefined, { timeoutMs: 50 })).rejects.toThrow(
    "Timed out waiting for catalog events.",
  );
});

it("does not emit events while idle", async () => {
  const response = await app.request("/api/pi/catalog/events");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const first = await reader.read();
  text += decoder.decode(first.value, { stream: true });
  // Wait briefly for any spurious updates; a timeout means the stream is quiet.
  const quiet = await Promise.race([
    reader.read().then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 1200)),
  ]);
  expect(quiet).toBe(true);
  await reader.cancel().catch(() => undefined);
  const frames = text
    .split("\n\n")
    .filter((frame) => frame.trim())
    .map((frame) => frame.trim());
  expect(frames).toHaveLength(1);
  expect(frames[0]).toMatch(/^data: \{"type":"snapshot"/);
}, 10_000);

it("includes historical sessions in the first snapshot after a cold start", async () => {
  const workspaces = await app
    .request("/api/pi/workspaces")
    .then((response) => response.json());
  const first = workspaces[0];
  const nested = join(
    directory,
    "data",
    "workspaces",
    first.id,
    "agent",
    "sessions",
    "legacy-subfolder",
  );
  mkdirSync(nested, { recursive: true });
  const legacyId = randomUUID();
  writeFileSync(
    join(nested, `2026-01-01T00-00-00-000Z_${legacyId}.jsonl`),
    [
      {
        type: "session",
        version: 3,
        id: legacyId,
        timestamp: new Date().toISOString(),
        cwd: first.path,
      },
      {
        type: "message",
        id: randomUUID(),
        parentId: null,
        timestamp: new Date().toISOString(),
        message: {
          role: "user",
          content: [{ type: "text", text: "Historical chat" }],
          timestamp: Date.now(),
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n") + "\n",
  );
  // A fresh app/hub has never flushed; the first subscription must read disk.
  const cold = createApp(settings, {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project-a"),
    globalSkillRoot: join(directory, "global"),
    systemSkillRoot: join(directory, "system"),
  });
  try {
    const response = await cold.request("/api/pi/catalog/events");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("\n\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => undefined);
    const data = text
      .split("\n")
      .find((line) => line.startsWith("data: "))!
      .slice("data: ".length);
    const snapshot = JSON.parse(data);
    expect(snapshot.type).toBe("snapshot");
    expect(
      snapshot.threads.some(
        (thread: { id: string; title: string }) =>
          thread.id === legacyId && thread.title === "Historical chat",
      ),
    ).toBe(true);
  } finally {
    await cold.dispose();
  }
});
