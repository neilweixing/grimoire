import { describe, expect, it, vi } from "vitest";
import { CatalogStore } from "./catalog-store";
import type { CatalogStreamState } from "./catalog-events";

const state = (
  overrides: Partial<CatalogStreamState> = {},
): CatalogStreamState => ({
  version: 3,
  workspaceIds: ["a", "b"],
  threads: [
    {
      id: "one",
      workspaceId: "a",
      title: "One",
      status: "idle",
      archived: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      messageCount: 1,
      sessionFile: "/sessions/one.jsonl",
    },
    {
      id: "two",
      workspaceId: "a",
      title: "Two",
      status: "running",
      archived: false,
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      messageCount: 2,
      sessionFile: "/sessions/two.jsonl",
    },
    {
      id: "other",
      workspaceId: "b",
      title: "Other",
      status: "idle",
      archived: false,
      createdAt: "2026-01-03T00:00:00.000Z",
      updatedAt: "2026-01-03T00:00:00.000Z",
      messageCount: 1,
      sessionFile: "/sessions/other.jsonl",
    },
  ],
  ...overrides,
});

describe("catalog store", () => {
  it("exposes workspace-scoped rows and running state", () => {
    const store = new CatalogStore();
    store.setState(state());
    const view = store.view();
    expect(view.getThreads("a").map((row) => row.id)).toEqual(["one", "two"]);
    expect(view.getThreads("b").map((row) => row.id)).toEqual(["other"]);
    expect(view.getRunning("a", "two")).toBe(true);
    expect(view.getRunning("a", "one")).toBe(false);
    expect(view.getCreatedAt("a", "one")).toBe("2026-01-01T00:00:00.000Z");
  });

  it("clears a local running overlay once the stream observes running then idle", () => {
    const store = new CatalogStore();
    store.setState(state());
    store.setLocalRunning("a", "one", true);
    expect(store.view().getRunning("a", "one")).toBe(true);
    store.setState(
      state({
        version: 4,
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "idle" } : thread,
        ),
      }),
    );
    // Lagging idle snapshots must not clear an optimistic local run.
    expect(store.view().getRunning("a", "one")).toBe(true);
    store.setState(
      state({
        version: 5,
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "running" } : thread,
        ),
      }),
    );
    store.setState(
      state({
        version: 6,
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "idle" } : thread,
        ),
      }),
    );
    expect(store.view().getRunning("a", "one")).toBe(false);
    expect(store.view().getThreads("a")[0]!.running).toBe(false);
  });

  it("exposes catalog titles for the active workspace", () => {
    const store = new CatalogStore();
    store.setState(state());
    expect(store.view().getTitle("a", "two")).toBe("Two");
    expect(store.view().getTitle("a", "missing")).toBeUndefined();
  });

  it("overlays local running state and notifies subscribers", () => {
    const store = new CatalogStore();
    store.setState(state());
    const listener = vi.fn();
    const unsubscribe = store.view().subscribe(listener);
    store.setLocalRunning("a", "one", true);
    expect(store.view().getRunning("a", "one")).toBe(true);
    expect(store.view().getThreads("a")[0]!.running).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.removeThread("a", "one");
    expect(
      store
        .view()
        .getThreads("a")
        .map((row) => row.id),
    ).toEqual(["two"]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("handles thread ids containing colons without colliding overlays", () => {
    const store = new CatalogStore();
    store.setState(
      state({
        threads: [
          {
            id: "a:b",
            workspaceId: "a",
            title: "Colon",
            status: "idle",
            archived: false,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            messageCount: 1,
            sessionFile: "/sessions/colon.jsonl",
          },
        ],
      }),
    );
    store.setLocalRunning("a", "a:b", true);
    expect(store.view().getRunning("a", "a:b")).toBe(true);
    expect(store.view().getRunning("a", "b")).toBeUndefined();
  });

  it("returns a stable view object and keeps overlays until the stream reports idle", () => {
    const store = new CatalogStore();
    store.setState(state());
    expect(store.view()).toBe(store.view());
    store.setLocalRunning("a", "one", true);
    store.setState(
      state({
        version: 4,
        threads: state().threads.map((thread) =>
          thread.id === "other" ? { ...thread, status: "running" } : thread,
        ),
      }),
    );
    // Unrelated stream updates must not clear the optimistic overlay.
    expect(store.view().getRunning("a", "one")).toBe(true);
  });

  it("does not let a local idle value mask a server-side running state", () => {
    const store = new CatalogStore();
    store.setState(state());
    store.setLocalRunning("a", "one", false);
    store.setState(
      state({
        version: 4,
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "running" } : thread,
        ),
      }),
    );
    expect(store.view().getRunning("a", "one")).toBe(true);
  });

  it("keeps the server running state authoritative after a local running overlay", () => {
    const store = new CatalogStore();
    store.setState(
      state({
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "running" } : thread,
        ),
      }),
    );
    store.setLocalRunning("a", "one", true);
    store.setState(
      state({
        version: 4,
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "idle" } : thread,
        ),
      }),
    );
    expect(store.view().getRunning("a", "one")).toBe(false);
    expect(store.view().getThreads("a")[0]!.running).toBe(false);
  });

  it("resets local running overlays when a reconnect snapshot arrives", () => {
    const store = new CatalogStore();
    store.setState(state());
    store.setLocalRunning("a", "one", true);
    expect(store.view().getRunning("a", "one")).toBe(true);
    // A reconnect snapshot is authoritative even though the thread is idle.
    store.setState(
      state({
        version: 9,
        threads: state().threads.map((thread) =>
          thread.id === "one" ? { ...thread, status: "idle" } : thread,
        ),
      }),
      { snapshot: true },
    );
    expect(store.view().getRunning("a", "one")).toBe(false);
    expect(store.view().getThreads("a")[0]!.running).toBe(false);
  });
});
