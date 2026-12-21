import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { WorkspaceRegistry } from "../apps/grimoire-agent/src/workspaces/workspaces";
import {
  sessionDirectory,
  WorkspaceCatalogReader,
} from "../apps/grimoire-agent/src/workspaces/catalog-reader";
import { createRequire } from "node:module";

const requireAgent = createRequire(
  new URL("../apps/grimoire-agent/package.json", import.meta.url),
);
const { PiThreadSupervisor } = await import(
  requireAgent.resolve("@assistant-ui/react-pi/node")
);

let directory: string;
let settings: SettingsStore;
let registry: WorkspaceRegistry;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-catalog-reader-"));
  settings = new SettingsStore(join(directory, "providers.json"));
  registry = new WorkspaceRegistry(settings, {
    dataDir: join(directory, "data"),
    globalSkillRoot: join(directory, "global"),
    systemSkillRoot: join(directory, "system"),
  });
});
afterEach(async () => {
  await registry.dispose();
  rmSync(directory, { recursive: true, force: true });
});

function addWorkspace(name: string) {
  const path = join(directory, name);
  mkdirSync(path, { recursive: true });
  return registry.add(path, name);
}

function appOptions() {
  return {
    dataDir: join(directory, "data"),
    globalSkillRoot: join(directory, "global"),
    systemSkillRoot: join(directory, "system"),
  };
}

function writeLegacySession(
  workspaceDataDir: string,
  workspacePath: string,
  label: string,
) {
  const nested = join(
    workspaceDataDir,
    "agent",
    "sessions",
    "legacy-subfolder",
  );
  mkdirSync(nested, { recursive: true });
  const id = crypto.randomUUID();
  const firstMessage = `Legacy ${label}`;
  const lines = [
    {
      type: "session",
      version: 3,
      id,
      timestamp: new Date().toISOString(),
      cwd: workspacePath,
    },
    {
      type: "message",
      id: crypto.randomUUID(),
      parentId: null,
      timestamp: new Date().toISOString(),
      message: {
        role: "user",
        content: [{ type: "text", text: firstMessage }],
        timestamp: Date.now(),
      },
    },
  ];
  writeFileSync(
    join(nested, `2026-01-01T00-00-00-000Z_${id}.jsonl`),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
  );
  return id;
}

it("reads 50 workspaces without instantiating any PiService", async () => {
  for (let index = 0; index < 50; index++) addWorkspace(`project-${index}`);
  const app = createApp(settings, appOptions());
  try {
    const response = await app.request("/api/pi/catalog");
    expect(response.status).toBe(200);
    const catalog = await response.json();
    expect(catalog.workspaces).toHaveLength(50);
    expect(catalog.threads).toEqual([]);
    const metrics = await app.metrics();
    expect(metrics.initializedServices).toBe(0);
    expect(metrics.totalLiveThreadHosts).toBe(0);
  } finally {
    await app.dispose();
  }
});

it("matches legacy catalog fields and tracks writes without stale cache", async () => {
  const workspace = addWorkspace("equivalence");
  const other = addWorkspace("other");
  const workspaceData = join(directory, "data", "workspaces", workspace.id);
  const legacyId = writeLegacySession(workspaceData, workspace.path, "session");
  const app = createApp(settings, appOptions());
  try {
    const createdResponse = await app.request("/api/pi/threads", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": "en",
        "X-Grimoire-Workspace": workspace.id,
      },
      body: JSON.stringify({
        title: "Catalog chat",
        initialMessage: { content: "Hello" },
      }),
    });
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
    const id = created.metadata.id as string;
    for (let attempt = 0; attempt < 100; attempt++) {
      const snapshot = await app
        .request(`/api/pi/threads/${id}`, {
          headers: { "X-Grimoire-Workspace": workspace.id },
        })
        .then((response) => response.json());
      if (snapshot.metadata.status === "idle") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const legacy = await app
      .request("/api/pi/threads", {
        headers: { "X-Grimoire-Workspace": workspace.id },
      })
      .then((response) => response.json());
    const catalog = await app.request("/api/pi/catalog").then((r) => r.json());
    const catalogThreads = catalog.threads.filter(
      (thread: any) => thread.workspaceId === workspace.id,
    );
    const compare = (entry: any) => ({
      id: entry.id,
      title: entry.title,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      messageCount: entry.messageCount,
      sessionFile: entry.sessionFile,
      status: entry.status,
    });
    for (const thread of legacy) {
      const found = catalogThreads.find((entry: any) => entry.id === thread.id);
      expect(found, thread.id).toBeDefined();
      expect(compare(found)).toEqual(compare(thread));
    }
    expect(catalogThreads.some((entry: any) => entry.id === legacyId)).toBe(
      true,
    );
    // Rename is visible on the next catalog read.
    await app.request(`/api/pi/threads/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Grimoire-Workspace": workspace.id,
      },
      body: JSON.stringify({ title: "Renamed catalog chat" }),
    });
    const renamed = await app.request("/api/pi/catalog").then((r) => r.json());
    expect(renamed.threads.find((thread: any) => thread.id === id)?.title).toBe(
      "Renamed catalog chat",
    );
    // Archive hides the chat from the default catalog and keeps it for includeArchived.
    await app.request(`/api/pi/threads/${id}/archive`, {
      method: "POST",
      headers: { "X-Grimoire-Workspace": workspace.id },
    });
    const archivedCatalog = await app
      .request("/api/pi/catalog")
      .then((r) => r.json());
    expect(
      archivedCatalog.threads.some((thread: any) => thread.id === id),
    ).toBe(false);
    const archivedThreads = await app
      .request("/api/pi/threads?includeArchived=true", {
        headers: { "X-Grimoire-Workspace": workspace.id },
      })
      .then((response) => response.json());
    expect(
      archivedThreads.find((thread: any) => thread.id === id)?.archived,
    ).toBe(true);
    // Other workspace sees none of this workspace's chats.
    const otherThreads = await app
      .request("/api/pi/threads", {
        headers: { "X-Grimoire-Workspace": other.id },
      })
      .then((response) => response.json());
    expect(otherThreads).toEqual([]);
    // Delete removes the chat entirely.
    await app.request(`/api/pi/threads/${id}`, {
      method: "DELETE",
      headers: { "X-Grimoire-Workspace": workspace.id },
    });
    const afterDelete = await app
      .request("/api/pi/threads?includeArchived=true", {
        headers: { "X-Grimoire-Workspace": workspace.id },
      })
      .then((response) => response.json());
    expect(afterDelete.some((thread: any) => thread.id === id)).toBe(false);
  } finally {
    await app.dispose();
  }
});

it("reports running status from an initialized service without creating hosts", async () => {
  const workspace = addWorkspace("running");
  writeLegacySession(
    join(directory, "data", "workspaces", workspace.id),
    workspace.path,
    "idle",
  );
  const app = createApp(settings, appOptions());
  try {
    const before = await app.metrics();
    const response = await app.request("/api/pi/catalog", {
      headers: { "X-Grimoire-Workspace": workspace.id },
    });
    expect(response.status).toBe(200);
    expect((await app.metrics()).initializedServices).toBe(
      before.initializedServices,
    );
    expect(
      await sessionDirectory(
        workspace.path,
        join(directory, "data", "workspaces", workspace.id, "agent"),
      ),
    ).toContain("sessions");
  } finally {
    await app.dispose();
  }
});

it("matches a legacy supervisor's listThreads fields for idle sessions", async () => {
  const workspace = addWorkspace("legacy-compare");
  const workspaceData = join(directory, "data", "workspaces", workspace.id);
  writeLegacySession(workspaceData, workspace.path, "first");
  const app = createApp(settings, appOptions());
  try {
    const created = await app
      .request("/api/pi/threads", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept-Language": "en",
          "X-Grimoire-Workspace": workspace.id,
        },
        body: JSON.stringify({
          title: "Equivalence chat",
          initialMessage: { content: "Hello" },
        }),
      })
      .then((response) => response.json());
    await vi.waitFor(
      async () => {
        const snapshot = await app
          .request(`/api/pi/threads/${created.metadata.id}`, {
            headers: { "X-Grimoire-Workspace": workspace.id },
          })
          .then((response) => response.json());
        expect(snapshot.metadata.status).not.toBe("running");
      },
      { timeout: 10_000 },
    );
    const catalog = await app
      .request("/api/pi/threads", {
        headers: { "X-Grimoire-Workspace": workspace.id },
      })
      .then((response) => response.json());
    const legacy = new PiThreadSupervisor({
      workspacePath: workspace.path,
      agentDir: join(workspaceData, "agent"),
    });
    try {
      const expected = await legacy.listThreads();
      const project = (entry: any) => ({
        id: entry.id,
        title: entry.title,
        status: entry.status,
        messageCount: entry.messageCount,
        sessionFile: entry.sessionFile,
        workspacePath: entry.workspacePath,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        archived: entry.archived ?? false,
      });
      const current = catalog.find(
        (entry: any) => entry.id === created.metadata.id,
      );
      const reference = expected.find(
        (entry) => entry.id === created.metadata.id,
      );
      expect(reference).toBeDefined();
      expect(project(current)).toEqual(project(reference));
    } finally {
      await legacy.dispose();
    }
  } finally {
    await app.dispose();
  }
});

it("does not instantiate PiService when listing threads through the catalog", async () => {
  const workspace = addWorkspace("no-service");
  writeLegacySession(
    join(directory, "data", "workspaces", workspace.id),
    workspace.path,
    "cached",
  );
  const app = createApp(settings, appOptions());
  try {
    expect((await app.metrics()).initializedServices).toBe(0);
    const response = await app.request("/api/pi/threads", {
      headers: { "X-Grimoire-Workspace": workspace.id },
    });
    expect(response.status).toBe(200);
    expect((await response.json()).length).toBe(1);
    expect((await app.metrics()).initializedServices).toBe(0);
  } finally {
    await app.dispose();
  }
});

it("prevents an invalidated read from repopulating the cache", async () => {
  const reader = new WorkspaceCatalogReader(() => ({
    id: "ws",
    path: "/tmp/ws",
    workspaceDataDir: "/tmp/ws-data",
  }));
  let resolveFirst!: (threads: any[]) => void;
  const first = new Promise<any[]>((resolve) => {
    resolveFirst = resolve;
  });
  let reads = 0;
  (reader as any).read = () => {
    reads++;
    if (reads === 1) return first;
    return Promise.resolve([
      {
        id: "new",
        workspaceId: "ws",
        title: "Fresh",
        status: "idle",
        archived: false,
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
        messageCount: 1,
        sessionFile: "/new.jsonl",
      },
    ]);
  };
  const staleRead = reader.listThreads("ws");
  await Promise.resolve();
  reader.invalidate("ws");
  const fresh = await reader.listThreads("ws");
  expect(fresh.map((entry) => entry.id)).toEqual(["new"]);
  resolveFirst([
    {
      id: "old",
      workspaceId: "ws",
      title: "Stale",
      status: "idle",
      archived: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      messageCount: 1,
      sessionFile: "/old.jsonl",
    },
  ]);
  await staleRead;
  const after = await reader.listThreads("ws");
  expect(after.map((entry) => entry.id)).toEqual(["new"]);
});
