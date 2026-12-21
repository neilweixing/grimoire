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
});
