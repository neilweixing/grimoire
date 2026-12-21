import type {
  CatalogEvent,
  CatalogSnapshotMessage,
  CatalogThread,
} from "@grimoire/core";

export type CatalogWorkspaceState = {
  id: string;
  path: string;
  threads: Map<string, CatalogThread>;
};

type CatalogProvider = () => Promise<{
  workspaces: Array<{ id: string; path: string; threads: CatalogThread[] }>;
}>;

type CatalogEventBody = CatalogEvent extends infer Event
  ? Event extends CatalogEvent
    ? Omit<Event, "version">
    : never
  : never;

const sameThread = (left: CatalogThread, right: CatalogThread) =>
  left.workspaceId === right.workspaceId &&
  left.title === right.title &&
  left.status === right.status &&
  left.archived === right.archived &&
  left.createdAt === right.createdAt &&
  left.updatedAt === right.updatedAt &&
  left.messageCount === right.messageCount &&
  left.sessionFile === right.sessionFile &&
  left.workspacePath === right.workspacePath &&
  left.parentSessionPath === right.parentSessionPath;

/** Global versioned catalog state with serialized refreshes and synchronous fan-out. */
export class CatalogHub {
  private version = 1;
  private readonly workspaces = new Map<string, CatalogWorkspaceState>();
  private readonly listeners = new Set<(event: CatalogEvent) => void>();
  private pending?: Promise<void>;
  private pendingIds = new Set<string>();
  // A fresh hub has not read the on-disk catalog yet; the first flush must load
  // existing history instead of returning an empty snapshot.
  private dirty = true;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly provider: CatalogProvider) {}

  snapshot(): CatalogSnapshotMessage {
    const workspaces = [...this.workspaces.values()].map((workspace) => ({
      id: workspace.id,
      path: workspace.path,
      threads: [...workspace.threads.values()],
    }));
    return {
      type: "snapshot",
      version: this.version,
      workspaces,
      threads: workspaces.flatMap((workspace) => workspace.threads),
    };
  }

  /** Sends the authoritative snapshot synchronously, then live events. */
  subscribe(listener: (event: CatalogEvent) => void) {
    listener(this.snapshot());
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify(workspaceId?: string) {
    if (workspaceId) this.pendingIds.add(workspaceId);
    else this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch(() => undefined);
    }, 10);
    this.timer.unref?.();
  }

  /** Serializes refreshes; concurrent callers await the same run and re-check. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    while (this.pending) {
      await this.pending;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
    }
    if (!this.pendingIds.size && !this.dirty) return;
    const run = (async () => {
      for (;;) {
        const ids = [...this.pendingIds];
        const full = this.dirty;
        this.pendingIds.clear();
        this.dirty = false;
        if (!ids.length && !full) return;
        try {
          await this.apply(ids);
        } catch (error) {
          // Keep the failed refresh pending so the next flush/reconnect retries.
          this.dirty = true;
          for (const id of ids) this.pendingIds.add(id);
          throw error;
        }
        if (!this.pendingIds.size && !this.dirty) return;
      }
    })();
    const tracked = run.finally(() => {
      if (this.pending === tracked) this.pending = undefined;
    });
    this.pending = tracked;
    await tracked;
  }

  private async apply(_ids: string[]) {
    // The reader caches per workspace, so a full snapshot only re-reads
    // invalidated workspaces while keeping ordering and diffs trivial.
    const current = await this.provider();
    const next = new Map(
      current.workspaces.map((workspace) => [workspace.id, workspace]),
    );
    for (const id of [...this.workspaces.keys()])
      if (!next.has(id)) {
        this.workspaces.delete(id);
        this.emit({ type: "workspace-removed", workspaceId: id });
      }
    for (const workspace of next.values()) {
      const previous = this.workspaces.get(workspace.id);
      if (!previous || previous.path !== workspace.path) {
        this.workspaces.set(workspace.id, {
          id: workspace.id,
          path: workspace.path,
          threads: new Map(),
        });
        this.emit({
          type: "workspace-upserted",
          workspace: { id: workspace.id, path: workspace.path },
        });
      }
    }
    for (const workspace of next.values()) {
      const state = this.workspaces.get(workspace.id)!;
      const visible = new Map(
        workspace.threads
          .filter((thread) => !thread.archived)
          .map((thread) => [thread.id, thread]),
      );
      for (const id of [...state.threads.keys()])
        if (!visible.has(id)) {
          state.threads.delete(id);
          this.emit({
            type: "thread-removed",
            workspaceId: workspace.id,
            threadId: id,
          });
        }
      for (const [id, thread] of visible) {
        const previous = state.threads.get(id);
        if (!previous || !sameThread(previous, thread)) {
          state.threads.set(id, thread);
          this.emit({ type: "thread-upserted", thread });
        }
      }
    }
  }

  private emit(body: CatalogEventBody) {
    const event = { ...body, version: ++this.version } as CatalogEvent;
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // One failing subscriber must not block the rest.
      }
    }
  }
}
