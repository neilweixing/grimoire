import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let service: PiService;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-host-eviction-"));
  mkdirSync(join(directory, "project"));
  service = new PiService(
    new SettingsStore(join(directory, "providers.json")),
    {
      workspace: join(directory, "project"),
      dataDir: join(directory, "data"),
      globalSkillRoot: join(directory, "skills"),
      systemSkillRoot: join(directory, "system-skills"),
      hostIdleTtlMs: 0,
    },
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await service.dispose();
  rmSync(directory, { recursive: true, force: true });
});

const idle = async (id: string) => {
  const supervisor = await service.supervisor();
  await vi.waitFor(
    async () =>
      expect((await supervisor.getThread(id)).metadata.status).toBe("idle"),
    { timeout: 10_000 },
  );
};

async function persistedChat() {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await supervisor.sendMessage(metadata.id, { content: "Hello" });
  await idle(metadata.id);
  return { supervisor, id: metadata.id };
}

it("never evicts a host that still holds a recovered queue", async () => {
  const { supervisor, id } = await persistedChat();
  const host = (supervisor as any).hosts.get(id);
  host.recoveredQueue = { steering: [], followUp: ["saved draft"] };
  expect(await supervisor.evictHost(id)).toBe(false);
  expect(supervisor.hostMetrics().liveHosts).toBe(1);
  expect(await supervisor.clearQueue(id)).toEqual({
    steering: [],
    followUp: ["saved draft"],
  });
  expect(await supervisor.evictHost(id)).toBe(true);
  expect(supervisor.hostMetrics().liveHosts).toBe(0);
  expect(supervisor.hostMetrics().evictedHostsTotal).toBe(1);
});

it("never evicts an unpersisted new chat", async () => {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  expect(await supervisor.evictHost(metadata.id)).toBe(false);
  expect(supervisor.hostMetrics().liveHosts).toBe(1);
  const snapshot = await supervisor.getThread(metadata.id);
  expect(snapshot.metadata.status).toBe("idle");
});

it("serializes concurrent requests behind a slow eviction without duplicate hosts", async () => {
  const { supervisor, id } = await persistedChat();
  const host = (supervisor as any).hosts.get(id);
  const originalDispose = host.dispose;
  let activeDispose = 0;
  let maxActiveDispose = 0;
  host.dispose = async () => {
    activeDispose++;
    maxActiveDispose = Math.max(maxActiveDispose, activeDispose);
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await originalDispose();
    } finally {
      activeDispose--;
    }
  };
  const evicting = supervisor.evictHost(id);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const [renamed, thinking, sent] = await Promise.all([
    supervisor.renameThread(id, "Renamed during eviction"),
    supervisor.setThinkingLevel(id, "off"),
    supervisor.sendMessage(id, { content: "Message after eviction" }),
  ]);
  expect(renamed).toBeUndefined();
  expect(thinking).toBeUndefined();
  expect(sent).toBeUndefined();
  expect(await evicting).toBe(true);
  expect(maxActiveDispose).toBe(1);
  expect(supervisor.hostMetrics().liveHosts).toBe(1);
  await idle(id);
  const snapshot = await supervisor.getThread(id);
  expect(snapshot.metadata.title).toBe("Renamed during eviction");
  expect(JSON.stringify(snapshot.messages)).toContain("Message after eviction");
});

it("keeps sequences monotonic and projection state after eviction and reopen", async () => {
  const { supervisor, id } = await persistedChat();
  const first = await supervisor.getThread(id);
  const lastSeq = first.seq ?? 0;
  expect(await supervisor.evictHost(id)).toBe(true);
  expect(supervisor.hostMetrics().liveHosts).toBe(0);
  const events: Array<{ seq: number; type: string }> = [];
  const unsubscribe = supervisor.subscribe(id, (event) => {
    events.push({ seq: event.seq, type: event.type });
  });
  try {
    // A cold snapshot has no sequence; the rebuilt host continues after the
    // retired offset once events are observed.
    await supervisor.getThread(id);
    await supervisor.sendMessage(id, { content: "Reopen after eviction" });
    await idle(id);
    const seqs = events.map((event) => event.seq);
    expect(seqs.length).toBeGreaterThan(0);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(seqs[0]).toBeGreaterThan(lastSeq);
    const after = await supervisor.getThread(id);
    expect(JSON.stringify(after.messages)).toContain("Reopen after eviction");
  } finally {
    unsubscribe();
  }
});

it("reschedules idle sweeps when hosts remain after a sweep", async () => {
  const { supervisor, id } = await persistedChat();
  // Simulate a TTL longer than the current sweep interval.
  (supervisor as any).hostIdleTtlMs = 30 * 60_000;
  const evicted = await supervisor.sweepIdleHosts(Date.now());
  expect(evicted).toBe(0);
  expect((supervisor as any).sweepTimer).toBeDefined();
  await supervisor.evictHost(id);
  (supervisor as any).hostIdleTtlMs = 0;
  await supervisor.sweepIdleHosts();
  expect((supervisor as any).sweepTimer).toBeUndefined();
});

it("re-enforces the host budget after a chat finishes", async () => {
  const { WorkspaceRegistry } =
    await import("../apps/grimoire-agent/src/workspaces/workspaces");
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "budget-providers.json")),
    {
      dataDir: join(directory, "budget-registry"),
      globalSkillRoot: join(directory, "skills"),
      systemSkillRoot: join(directory, "system-skills"),
      globalHostLimit: 1,
    },
  );
  try {
    const entries = ["first", "second"].map((name) => {
      const path = join(directory, `completed-${name}`);
      mkdirSync(path, { recursive: true });
      return registry.add(path);
    });
    const ids: string[] = [];
    for (const entry of entries) {
      const supervisor = await registry.service(entry.id).supervisor();
      const { metadata } = await supervisor.createThread();
      ids.push(metadata.id);
      await supervisor.sendMessage(metadata.id, { content: "Finish me" });
      await vi.waitFor(
        async () =>
          expect(
            (await supervisor.getThread(metadata.id)).metadata.status,
          ).toBe("idle"),
        { timeout: 10_000 },
      );
      registry.enforceHostBudget();
      await vi.waitFor(async () => {
        expect(
          (await registry.metrics()).totalLiveThreadHosts,
        ).toBeLessThanOrEqual(1);
      });
    }
    expect(ids).toHaveLength(2);
  } finally {
    await registry.dispose();
  }
});

it("enforces a global host budget across workspaces by least recent idle", async () => {
  const { WorkspaceRegistry } =
    await import("../apps/grimoire-agent/src/workspaces/workspaces");
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "registry-providers.json")),
    {
      dataDir: join(directory, "registry"),
      globalSkillRoot: join(directory, "skills"),
      systemSkillRoot: join(directory, "system-skills"),
      hostIdleTtlMs: 0,
      globalHostLimit: 1,
    },
  );
  try {
    const paths = ["a", "b"].map((name) => {
      const path = join(directory, `budget-${name}`);
      mkdirSync(path, { recursive: true });
      return path;
    });
    const entries = paths.map((path) => registry.add(path));
    const created: string[] = [];
    for (const entry of entries) {
      const serviceForEntry = registry.service(entry.id);
      const supervisor = await serviceForEntry.supervisor();
      const { metadata } = await supervisor.createThread();
      await supervisor.sendMessage(metadata.id, { content: "Budget chat" });
      await vi.waitFor(
        async () =>
          expect(
            (await supervisor.getThread(metadata.id)).metadata.status,
          ).toBe("idle"),
        { timeout: 10_000 },
      );
      created.push(metadata.id);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    registry.enforceHostBudget();
    await vi.waitFor(async () => {
      const metrics = await registry.metrics();
      expect(metrics.totalLiveThreadHosts).toBeLessThanOrEqual(1);
    });
  } finally {
    await registry.dispose();
  }
});
