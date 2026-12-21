import { describe, expect, it, vi } from "vitest";
import {
  applyCatalogEvent,
  connectCatalogStream,
  initialCatalogState,
  parseCatalogEvent,
  type CatalogStreamState,
} from "./catalog-events";
import type {
  CatalogEvent,
  CatalogSnapshotMessage,
  CatalogThread,
} from "@grimoire/core";

const thread = (
  id: string,
  overrides: Partial<CatalogThread> = {},
): CatalogThread => ({
  id,
  workspaceId: "workspace-a",
  title: `Chat ${id}`,
  status: "idle",
  archived: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  messageCount: 1,
  sessionFile: `/sessions/${id}.jsonl`,
  ...overrides,
});

const snapshot = (
  version: number,
  threads: CatalogThread[],
): CatalogSnapshotMessage => ({
  type: "snapshot",
  version,
  workspaces: [{ id: "workspace-a", path: "/project", threads }],
  threads,
});

const applyAll = (state: CatalogStreamState, events: CatalogEvent[]) =>
  events.reduce(
    (current, event) => applyCatalogEvent(current, event).state,
    state,
  );

describe("catalog event reducer", () => {
  it("replaces state with the authoritative snapshot", () => {
    const result = applyCatalogEvent(
      initialCatalogState,
      snapshot(4, [thread("one")]),
    );
    expect(result.status).toBe("applied");
    expect(result.state.version).toBe(4);
    expect(result.state.threads).toEqual([thread("one")]);
  });

  it("applies concurrent creates, renames, archive and status changes in order", () => {
    const state = applyAll(initialCatalogState, [
      snapshot(1, [thread("one")]),
      { type: "thread-upserted", version: 2, thread: thread("two") },
      {
        type: "thread-upserted",
        version: 3,
        thread: thread("one", {
          title: "Renamed",
          updatedAt: "2026-01-02T00:00:00.000Z",
        }),
      },
      {
        type: "thread-upserted",
        version: 4,
        thread: thread("two", { status: "running" }),
      },
      {
        type: "thread-removed",
        version: 5,
        workspaceId: "workspace-a",
        threadId: "one",
      },
    ]);
    expect(state.version).toBe(5);
    expect(state.threads).toEqual([thread("two", { status: "running" })]);
  });

  it("drops duplicates and requests recovery on a version gap", () => {
    const start = applyCatalogEvent(
      initialCatalogState,
      snapshot(1, [thread("one")]),
    );
    const duplicate = applyCatalogEvent(start.state, {
      type: "thread-removed",
      version: 1,
      workspaceId: "workspace-a",
      threadId: "one",
    });
    expect(duplicate.status).toBe("duplicate");
    expect(duplicate.state).toEqual(start.state);
    const gap = applyCatalogEvent(start.state, {
      type: "thread-upserted",
      version: 4,
      thread: thread("three"),
    });
    expect(gap.status).toBe("gap");
    expect(gap.state).toBe(start.state);
  });

  it("recovers from a reconnect with a fresh snapshot", () => {
    const stale = applyAll(initialCatalogState, [
      snapshot(3, [thread("one")]),
      { type: "thread-upserted", version: 4, thread: thread("two") },
    ]);
    const reconnected = applyCatalogEvent(stale, snapshot(9, [thread("ten")]));
    expect(reconnected.state.version).toBe(9);
    expect(reconnected.state.threads).toEqual([thread("ten")]);
  });

  it("rejects malformed event payloads", () => {
    expect(parseCatalogEvent("not json")).toBeUndefined();
    expect(
      parseCatalogEvent(JSON.stringify({ type: "snapshot" })),
    ).toBeUndefined();
  });
});

describe("catalog stream client", () => {
  it("reconnects after errors and consumes the new snapshot", () => {
    vi.useFakeTimers();
    const created: Array<{
      onmessage: ((event: { data: string }) => void) | null;
      onerror: (() => void) | null;
      onopen: (() => void) | null;
      close: () => void;
    }> = [];
    const states: CatalogStreamState[] = [];
    const errors: boolean[] = [];
    const stream = connectCatalogStream({
      createEventSource: () => {
        const source = {
          onmessage: null,
          onerror: null,
          onopen: null,
          close: vi.fn(),
        };
        created.push(source);
        return source;
      },
      onState: (state) => states.push(state),
      onError: (failed) => errors.push(failed),
      minDelayMs: 10,
      maxDelayMs: 40,
    });
    const first = created[0]!;
    first.onopen?.();
    first.onmessage?.({ data: JSON.stringify(snapshot(1, [thread("one")])) });
    first.onerror?.();
    expect(errors.at(-1)).toBe(true);
    vi.advanceTimersByTime(10);
    expect(created).toHaveLength(2);
    const second = created[1]!;
    second.onopen?.();
    second.onmessage?.({
      data: JSON.stringify(snapshot(5, [thread("five")])),
    });
    expect(errors.at(-1)).toBe(false);
    expect(states.at(-1)!.version).toBe(5);
    expect(states.at(-1)!.threads).toEqual([thread("five")]);
    stream.close();
    vi.useRealTimers();
  });

  it("reconnects with backoff when versions skip", () => {
    vi.useFakeTimers();
    const created: Array<{
      onmessage: ((event: { data: string }) => void) | null;
      onerror: (() => void) | null;
      onopen: (() => void) | null;
      close: () => void;
    }> = [];
    const stream = connectCatalogStream({
      createEventSource: () => {
        const source = {
          onmessage: null,
          onerror: null,
          onopen: null,
          close: vi.fn(),
        };
        created.push(source);
        return source;
      },
      minDelayMs: 10,
      maxDelayMs: 10,
    });
    const first = created[0]!;
    first.onmessage?.({ data: JSON.stringify(snapshot(1, [])) });
    first.onmessage?.({
      data: JSON.stringify({
        type: "thread-upserted",
        version: 4,
        thread: thread("lost"),
      }),
    });
    expect(first.close).toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(created).toHaveLength(2);
    stream.close();
    vi.useRealTimers();
  });

  it("marks authoritative snapshots separately from incremental updates", () => {
    const created: Array<{
      onmessage: ((event: { data: string }) => void) | null;
      onerror: (() => void) | null;
      onopen: (() => void) | null;
      close: () => void;
    }> = [];
    const updates: boolean[] = [];
    connectCatalogStream({
      createEventSource: () => {
        const source = {
          onmessage: null,
          onerror: null,
          onopen: null,
          close: vi.fn(),
        };
        created.push(source);
        return source;
      },
      onState: (_state, update) => updates.push(update.snapshot),
    });
    const source = created[0]!;
    source.onmessage?.({ data: JSON.stringify(snapshot(1, [])) });
    source.onmessage?.({
      data: JSON.stringify({
        type: "thread-upserted",
        version: 2,
        thread: thread("two"),
      }),
    });
    source.onmessage?.({ data: JSON.stringify(snapshot(9, [thread("ten")])) });
    expect(updates).toEqual([true, false, true]);
  });

  it("ignores late callbacks from a superseded EventSource", () => {
    vi.useFakeTimers();
    const created: Array<{
      onmessage: ((event: { data: string }) => void) | null;
      onerror: (() => void) | null;
      onopen: (() => void) | null;
      close: () => void;
    }> = [];
    const states: CatalogStreamState[] = [];
    const stream = connectCatalogStream({
      createEventSource: () => {
        const source = {
          onmessage: null,
          onerror: null,
          onopen: null,
          close: vi.fn(),
        };
        created.push(source);
        return source;
      },
      onState: (state) => states.push(state),
      minDelayMs: 10,
      maxDelayMs: 10,
    });
    const first = created[0]!;
    first.onerror?.();
    vi.advanceTimersByTime(10);
    expect(created).toHaveLength(2);
    const staleMessage = first.onmessage;
    const staleError = first.onerror;
    const second = created[1]!;
    // Late callbacks from the replaced EventSource must not affect state.
    staleMessage?.({ data: JSON.stringify(snapshot(1, [thread("stale")])) });
    staleError?.();
    expect(states).toHaveLength(0);
    expect(created).toHaveLength(2);
    second.onopen?.();
    second.onmessage?.({ data: JSON.stringify(snapshot(2, [thread("two")])) });
    expect(states.at(-1)?.version).toBe(2);
    stream.close();
    vi.useRealTimers();
  });
});
