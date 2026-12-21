import { expect, it, vi } from "vitest";
import { CatalogHub } from "../apps/grimoire-agent/src/workspaces/catalog-hub";

it("does not drop parameterless notifications made during an in-flight flush", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let version = 0;
  const provider = vi.fn(async () => {
    const current = ++version;
    if (current === 1) await gate;
    return {
      workspaces: [{ id: "a", path: "/a", threads: [] }],
    };
  });
  const hub = new CatalogHub(provider);
  hub.notify("a");
  const flushing = hub.flush();
  await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
  hub.notify();
  release();
  await flushing;
  expect(provider).toHaveBeenCalledTimes(2);
});

it("serializes concurrent flushes so apply never runs in parallel", async () => {
  let active = 0;
  let maxActive = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const provider = vi.fn(async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    await gate;
    active--;
    return { workspaces: [{ id: "a", path: "/a", threads: [] }] };
  });
  const hub = new CatalogHub(provider);
  hub.notify("a");
  const first = hub.flush();
  const second = hub.flush();
  await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
  release();
  await Promise.all([first, second]);
  expect(maxActive).toBe(1);
});

it("loads existing history on the first flush of a fresh hub", async () => {
  const provider = vi.fn(async () => ({
    workspaces: [
      {
        id: "a",
        path: "/a",
        threads: [
          {
            id: "existing",
            workspaceId: "a",
            title: "Existing chat",
            status: "idle" as const,
            archived: false,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            messageCount: 1,
            sessionFile: "/sessions/existing.jsonl",
          },
        ],
      },
    ],
  }));
  const hub = new CatalogHub(provider);
  await hub.flush();
  expect(provider).toHaveBeenCalledTimes(1);
  const snapshot = hub.snapshot();
  expect(snapshot.workspaces).toHaveLength(1);
  expect(snapshot.threads.map((thread) => thread.id)).toEqual(["existing"]);
});

it("retries a failed refresh on the next flush", async () => {
  let fail = true;
  const provider = vi.fn(async () => {
    if (fail) throw new Error("temporary disk failure");
    return {
      workspaces: [
        {
          id: "a",
          path: "/a",
          threads: [
            {
              id: "recovered",
              workspaceId: "a",
              title: "Recovered chat",
              status: "idle" as const,
              archived: false,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
              messageCount: 1,
              sessionFile: "/sessions/recovered.jsonl",
            },
          ],
        },
      ],
    };
  });
  const hub = new CatalogHub(provider);
  await expect(hub.flush()).rejects.toThrow("temporary disk failure");
  expect(provider).toHaveBeenCalledTimes(1);
  fail = false;
  await hub.flush();
  expect(provider).toHaveBeenCalledTimes(2);
  expect(hub.snapshot().threads.map((thread) => thread.id)).toEqual([
    "recovered",
  ]);
});
