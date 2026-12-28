import type { CatalogStreamState } from "./catalog-events";
import type { WorkspaceChat } from "./types";

type Listener = () => void;

/** Workspace-scoped view over the global catalog stream. */
export type CatalogView = {
  getThreads(workspaceId: string): WorkspaceChat[];
  getRunning(workspaceId: string, threadId: string): boolean | undefined;
  getCreatedAt(workspaceId: string, threadId: string): string | undefined;
  getUpdatedAt(workspaceId: string, threadId: string): string | undefined;
  getTitle(workspaceId: string, threadId: string): string | undefined;
  subscribe(listener: Listener): () => void;
};

type RunningEntry = {
  workspaceId: string;
  threadId: string;
};

const threadKey = (workspaceId: string, threadId: string) =>
  JSON.stringify([workspaceId, threadId]);

/** Owns catalog rows and native-running overlays outside the main App state. */
export class CatalogStore {
  private state: CatalogStreamState = {
    version: 0,
    threads: [],
    workspaceIds: [],
  };
  private readonly cache = new Map<string, WorkspaceChat[]>();
  private readonly listeners = new Set<Listener>();
  private readonly localRunning = new Map<string, RunningEntry>();
  private viewCache?: CatalogView;

  setState(state: CatalogStreamState, options: { snapshot?: boolean } = {}) {
    this.state = state;
    // A full snapshot (including a reconnect after missed events) is
    // authoritative for every thread, so stale optimistic overlays are reset.
    if (options.snapshot) this.localRunning.clear();
    for (const [key, entry] of [...this.localRunning.entries()]) {
      const thread = state.threads.find(
        (candidate) =>
          candidate.workspaceId === entry.workspaceId &&
          candidate.id === entry.threadId,
      );
      if (!thread || thread.status === "running") this.localRunning.delete(key);
    }
    this.cache.clear();
    this.emit();
  }

  setLocalRunning(workspaceId: string, threadId: string, running: boolean) {
    const key = threadKey(workspaceId, threadId);
    if (!running) {
      if (!this.localRunning.delete(key)) return;
      this.cache.clear();
      this.emit();
      return;
    }
    if (this.localRunning.has(key)) return;
    const thread = this.state.threads.find(
      (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
    );
    // The stream already reports this chat as running; no overlay is needed
    // and adding one could mask a later idle event.
    if (thread?.status === "running") return;
    this.localRunning.set(key, { workspaceId, threadId });
    this.cache.clear();
    this.emit();
  }

  renameThread(workspaceId: string, threadId: string, title: string) {
    let changed = false;
    const threads = this.state.threads.map((thread) => {
      if (thread.workspaceId !== workspaceId || thread.id !== threadId)
        return thread;
      if (thread.title === title) return thread;
      changed = true;
      return { ...thread, title };
    });
    if (!changed) return;
    this.state = { ...this.state, threads };
    this.cache.clear();
    this.emit();
  }

  removeThread(workspaceId: string, threadId: string) {
    this.localRunning.delete(threadKey(workspaceId, threadId));
    this.state = {
      ...this.state,
      threads: this.state.threads.filter(
        (thread) =>
          !(thread.workspaceId === workspaceId && thread.id === threadId),
      ),
    };
    this.cache.clear();
    this.emit();
  }

  private rows(workspaceId: string): WorkspaceChat[] {
    const cached = this.cache.get(workspaceId);
    if (cached) return cached;
    const rows = this.state.threads
      .filter((thread) => thread.workspaceId === workspaceId)
      .map((thread) => ({
        id: thread.id,
        title: thread.title || "",
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        workspaceId,
        running:
          this.localRunning.has(threadKey(workspaceId, thread.id)) ||
          thread.status === "running",
      }));
    this.cache.set(workspaceId, rows);
    return rows;
  }

  view(): CatalogView {
    if (this.viewCache) return this.viewCache;
    const getThreads = (workspaceId: string) => this.rows(workspaceId);
    const getRunning = (workspaceId: string, threadId: string) => {
      if (this.localRunning.has(threadKey(workspaceId, threadId))) return true;
      const thread = this.state.threads.find(
        (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
      );
      return thread ? thread.status === "running" : undefined;
    };
    const getCreatedAt = (workspaceId: string, threadId: string) =>
      this.state.threads.find(
        (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
      )?.createdAt;
    const getUpdatedAt = (workspaceId: string, threadId: string) =>
      this.state.threads.find(
        (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
      )?.updatedAt;
    const getTitle = (workspaceId: string, threadId: string) =>
      this.state.threads.find(
        (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
      )?.title;
    const subscribe = (listener: () => void) => {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    };
    this.viewCache = {
      getThreads,
      getRunning,
      getCreatedAt,
      getUpdatedAt,
      getTitle,
      subscribe,
    };
    return this.viewCache;
  }

  private emit() {
    for (const listener of [...this.listeners]) listener();
  }
}
