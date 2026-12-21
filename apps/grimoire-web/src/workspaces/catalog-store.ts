import type { CatalogStreamState } from "./catalog-events";
import type { WorkspaceChat } from "./types";

type Listener = () => void;

/** Workspace-scoped view over the global catalog stream. */
export type CatalogView = {
  getThreads(workspaceId: string): WorkspaceChat[];
  getRunning(workspaceId: string, threadId: string): boolean | undefined;
  getCreatedAt(workspaceId: string, threadId: string): string | undefined;
  subscribe(listener: Listener): () => void;
};

/** Owns catalog rows and native-running overlays outside the main App state. */
export class CatalogStore {
  private state: CatalogStreamState = {
    version: 0,
    threads: [],
    workspaceIds: [],
  };
  private readonly cache = new Map<string, WorkspaceChat[]>();
  private readonly listeners = new Set<Listener>();
  private readonly localRunning = new Map<string, boolean>();

  setState(state: CatalogStreamState) {
    this.state = state;
    this.cache.clear();
    this.emit();
  }

  setLocalRunning(workspaceId: string, threadId: string, running: boolean) {
    const key = `${workspaceId}:${threadId}`;
    if (this.localRunning.get(key) === running) return;
    this.localRunning.set(key, running);
    this.cache.clear();
    this.emit();
  }

  removeThread(workspaceId: string, threadId: string) {
    this.localRunning.delete(`${workspaceId}:${threadId}`);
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
        workspaceId,
        running:
          this.localRunning.get(`${workspaceId}:${thread.id}`) ??
          thread.status === "running",
      }));
    this.cache.set(workspaceId, rows);
    return rows;
  }

  view(): CatalogView {
    const getThreads = (workspaceId: string) => this.rows(workspaceId);
    const getRunning = (workspaceId: string, threadId: string) => {
      const local = this.localRunning.get(`${workspaceId}:${threadId}`);
      if (local !== undefined) return local;
      const thread = this.state.threads.find(
        (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
      );
      return thread ? thread.status === "running" : undefined;
    };
    const getCreatedAt = (workspaceId: string, threadId: string) =>
      this.state.threads.find(
        (entry) => entry.workspaceId === workspaceId && entry.id === threadId,
      )?.createdAt;
    const subscribe = (listener: () => void) => {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    };
    return { getThreads, getRunning, getCreatedAt, subscribe };
  }

  private emit() {
    for (const listener of [...this.listeners]) listener();
  }
}
