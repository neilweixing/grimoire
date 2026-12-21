import {
  catalogEventSchema,
  type CatalogEvent,
  type CatalogSnapshotMessage,
  type CatalogThread,
} from "@grimoire/core";

export type CatalogStreamState = {
  version: number;
  threads: CatalogThread[];
  workspaceIds: string[];
};

export type CatalogEventResult =
  | { status: "applied"; state: CatalogStreamState }
  | { status: "duplicate"; state: CatalogStreamState }
  | { status: "gap"; state: CatalogStreamState };

export const initialCatalogState: CatalogStreamState = {
  version: 0,
  threads: [],
  workspaceIds: [],
};

function applySnapshot(event: CatalogSnapshotMessage): CatalogStreamState {
  return {
    version: event.version,
    workspaceIds: event.workspaces.map((workspace) => workspace.id),
    threads: event.workspaces.flatMap((workspace) =>
      workspace.threads.filter((thread) => !thread.archived),
    ),
  };
}

export function applyCatalogEvent(
  state: CatalogStreamState,
  event: CatalogEvent,
): CatalogEventResult {
  if (event.type === "snapshot") {
    // A reconnecting stream receives a new authoritative snapshot; always
    // accept it even when its version is not strictly greater.
    return { status: "applied", state: applySnapshot(event) };
  }
  if (event.version <= state.version) return { status: "duplicate", state };
  if (event.version !== state.version + 1) return { status: "gap", state };
  const threads = [...state.threads];
  const workspaceIds = new Set(state.workspaceIds);
  const upsert = (thread: CatalogThread) => {
    const index = threads.findIndex(
      (entry) =>
        entry.workspaceId === thread.workspaceId && entry.id === thread.id,
    );
    if (index === -1) threads.push(thread);
    else threads[index] = thread;
  };
  const remove = (workspaceId: string, threadId: string) => {
    const index = threads.findIndex(
      (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
    );
    if (index !== -1) threads.splice(index, 1);
  };
  switch (event.type) {
    case "workspace-upserted":
      workspaceIds.add(event.workspace.id);
      break;
    case "workspace-removed":
      workspaceIds.delete(event.workspaceId);
      for (let index = threads.length - 1; index >= 0; index--)
        if (threads[index]!.workspaceId === event.workspaceId)
          threads.splice(index, 1);
      break;
    case "thread-upserted":
      if (event.thread.archived)
        remove(event.thread.workspaceId, event.thread.id);
      else upsert(event.thread);
      break;
    case "thread-removed":
      remove(event.workspaceId, event.threadId);
      break;
  }
  return {
    status: "applied",
    state: {
      version: event.version,
      threads,
      workspaceIds: [...workspaceIds],
    },
  };
}

export function parseCatalogEvent(data: string): CatalogEvent | undefined {
  try {
    const parsed = catalogEventSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

type EventSourceLike = {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: (() => void) | null;
  onopen: (() => void) | null;
  close(): void;
};

export type CatalogStateUpdate = {
  /** True for full authoritative snapshots, including reconnect recovery. */
  snapshot: boolean;
};

export type CatalogStreamOptions = {
  url?: string;
  createEventSource?: (url: string) => EventSourceLike;
  onState?: (state: CatalogStreamState, update: CatalogStateUpdate) => void;
  onError?: (failed: boolean) => void;
  minDelayMs?: number;
  maxDelayMs?: number;
};

/** Subscribe to the global catalog SSE stream with bounded reconnect backoff. */
export function connectCatalogStream(options: CatalogStreamOptions = {}) {
  const url = options.url ?? "/api/pi/catalog/events";
  if (!options.createEventSource && typeof EventSource === "undefined") {
    // Environments without EventSource (SSR, tests) skip the live catalog.
    return { state: () => initialCatalogState, close() {} };
  }
  const create =
    options.createEventSource ??
    ((target: string) => new EventSource(target) as unknown as EventSourceLike);
  const minDelay = options.minDelayMs ?? 500;
  const maxDelay = options.maxDelayMs ?? 15_000;
  let state = initialCatalogState;
  let source: EventSourceLike | undefined;
  let closed = false;
  let retryDelay = minDelay;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let failed = false;

  const setFailed = (value: boolean) => {
    if (failed === value) return;
    failed = value;
    options.onError?.(value);
  };

  const detach = (target: EventSourceLike) => {
    target.onopen = null;
    target.onmessage = null;
    target.onerror = null;
    target.close();
  };

  const open = () => {
    if (closed) return;
    const current = create(url);
    source = current;
    current.onopen = () => {
      if (closed || current !== source) return;
      retryDelay = minDelay;
      setFailed(false);
    };
    current.onmessage = (message) => {
      if (closed || current !== source) return;
      const event = parseCatalogEvent(String(message.data));
      if (!event) return;
      if (event.type === "snapshot") {
        state = applySnapshot(event);
        options.onState?.(state, { snapshot: true });
        return;
      }
      const result = applyCatalogEvent(state, event);
      if (result.status === "applied") {
        state = result.state;
        options.onState?.(state, { snapshot: false });
      } else if (result.status === "gap") {
        // A missing version means events were lost; rebuild for a new snapshot.
        detach(current);
        source = undefined;
        scheduleReconnect();
      }
    };
    current.onerror = () => {
      if (closed || current !== source) return;
      detach(current);
      source = undefined;
      setFailed(true);
      scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (closed || retryTimer) return;
    setFailed(true);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      open();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, maxDelay);
  };

  open();
  return {
    state: () => state,
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (source) detach(source);
      source = undefined;
    },
  };
}
