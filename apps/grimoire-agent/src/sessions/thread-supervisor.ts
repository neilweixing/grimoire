import { PiThreadSupervisor } from "@assistant-ui/react-pi/node";
import type {
  PiClientEvent,
  PiSendMessageInput,
  PiThreadSnapshot,
} from "@assistant-ui/react-pi";
import type { ThinkingLevel } from "@grimoire/core";
import type { InputSources } from "./input-sources.js";

type Options = ConstructorParameters<typeof PiThreadSupervisor>[0];
type Subscription = {
  listener: (event: PiClientEvent) => void;
  options?: { includeSnapshot?: boolean };
  unsubscribe: () => void;
};
type ThreadHost = {
  native: PiThreadSupervisor;
  offset: number;
  sequence: number;
  subscriptions: Set<Subscription>;
  reloading?: Promise<void>;
};

/** Keep Pi's execution loop intact; scope native hosts so idle reloads never stop another chat. */
export class GrimoireThreadSupervisor extends PiThreadSupervisor {
  private readonly hosts = new Map<string, ThreadHost>();
  private readonly archivedThreads = new Set<string>();
  constructor(
    private readonly hostOptions: Options,
    private readonly sources: InputSources,
    private readonly controlCommand: string,
    private readonly checkpoint: (id: string) => void,
  ) {
    super(hostOptions);
  }
  private host(threadId: string): ThreadHost {
    let host = this.hosts.get(threadId);
    if (!host) {
      host = {
        native: new PiThreadSupervisor(this.hostOptions),
        offset: 0,
        sequence: 0,
        subscriptions: new Set(),
      };
      this.hosts.set(threadId, host);
    }
    return host;
  }
  private snapshot(
    threadId: string,
    host: ThreadHost,
    snapshot: PiThreadSnapshot,
  ): PiThreadSnapshot {
    const seq =
      snapshot.seq === undefined ? undefined : host.offset + snapshot.seq;
    if (seq !== undefined) host.sequence = Math.max(host.sequence, seq);
    return {
      ...snapshot,
      ...(seq === undefined ? {} : { seq }),
      metadata: {
        ...snapshot.metadata,
        archived: this.archivedThreads.has(threadId),
      },
    };
  }
  private attach(
    threadId: string,
    host: ThreadHost,
    subscription: Subscription,
    refreshed = false,
  ) {
    const native = host.native;
    const offset = host.offset;
    subscription.unsubscribe = native.subscribe(
      threadId,
      (event) => {
        if (host.native !== native) return;
        const seq = offset + event.seq;
        host.sequence = Math.max(host.sequence, seq);
        subscription.listener(
          event.type === "snapshot"
            ? {
                ...event,
                seq,
                snapshot: this.snapshot(threadId, host, event.snapshot),
              }
            : { ...event, seq },
        );
      },
      refreshed ? { includeSnapshot: true } : subscription.options,
    );
  }
  override async createThread(
    input?: Parameters<PiThreadSupervisor["createThread"]>[0],
  ) {
    const native = new PiThreadSupervisor(this.hostOptions);
    try {
      const snapshot = await native.createThread(input);
      const host = {
        native,
        offset: 0,
        sequence: snapshot.seq ?? 0,
        subscriptions: new Set<Subscription>(),
      };
      this.hosts.set(snapshot.metadata.id, host);
      return this.snapshot(snapshot.metadata.id, host, snapshot);
    } catch (error) {
      await native.dispose();
      throw error;
    }
  }
  override async listThreads(
    input?: Parameters<PiThreadSupervisor["listThreads"]>[0],
  ) {
    // A fresh native catalog observes renames and deletes made by every thread host.
    const catalog = new PiThreadSupervisor(this.hostOptions);
    try {
      return (
        await Promise.all(
          (await catalog.listThreads({ ...input, includeArchived: true })).map(
            async (thread) => {
              const host = this.hosts.get(thread.id);
              const live = host
                ? await host.native.getThread(thread.id)
                : undefined;
              return {
                ...thread,
                ...(live ? { status: live.metadata.status } : {}),
                archived: this.archivedThreads.has(thread.id),
              };
            },
          ),
        )
      ).filter((thread) => input?.includeArchived || !thread.archived);
    } finally {
      await catalog.dispose();
    }
  }
  override async getThread(threadId: string): Promise<PiThreadSnapshot> {
    const host = this.host(threadId);
    const native = host.native;
    const snapshot = await native.getThread(threadId);
    if (native !== host.native) return this.getThread(threadId);
    return this.snapshot(threadId, host, snapshot);
  }
  override async sendMessage(threadId: string, input: PiSendMessageInput) {
    const host = this.host(threadId);
    if (host.reloading) await host.reloading;
    await this.sources.send(threadId, input.content, () =>
      host.native.sendMessage(threadId, input),
    );
    this.sources.reconcile(
      threadId,
      (await host.native.getThread(threadId)).metadata.queuedMessages ?? [],
    );
  }
  override subscribe(
    threadId: string,
    listener: Subscription["listener"],
    options?: Subscription["options"],
  ) {
    const host = this.host(threadId);
    const subscription = { listener, options, unsubscribe: () => {} };
    host.subscriptions.add(subscription);
    this.attach(threadId, host, subscription);
    return () => {
      host.subscriptions.delete(subscription);
      subscription.unsubscribe();
    };
  }
  async reloadThread(threadId: string): Promise<void> {
    const host = this.host(threadId);
    if (host.reloading) return host.reloading;
    const task = (async () => {
      const snapshot = await host.native.getThread(threadId);
      if (snapshot.metadata.status === "running")
        throw new Error("Stop the running task before reloading integrations.");
      const offset =
        Math.max(host.sequence, host.offset + (snapshot.seq ?? 0)) + 1;
      this.checkpoint(threadId);
      for (const subscription of host.subscriptions) subscription.unsubscribe();
      await host.native.dispose();
      host.native = new PiThreadSupervisor(this.hostOptions);
      host.offset = offset;
      const ready = new Promise<void>((resolve, reject) => {
        const unsubscribe = host.native.subscribe(threadId, (event) => {
          if (event.type === "snapshot" || event.type === "error") {
            unsubscribe();
            if (event.type === "error") reject(new Error(event.error));
            else resolve();
          }
        });
      });
      for (const subscription of host.subscriptions)
        this.attach(threadId, host, subscription, true);
      await ready;
    })();
    host.reloading = task;
    try {
      await task;
    } finally {
      host.reloading = undefined;
    }
  }
  override async cancelRun(threadId: string) {
    await this.hosts.get(threadId)?.native.cancelRun(threadId);
  }
  override async clearQueue(threadId: string) {
    const cleared = await this.host(threadId).native.clearQueue(threadId);
    this.sources.clear(threadId);
    return cleared;
  }
  override async setModel(
    threadId: string,
    input: Parameters<PiThreadSupervisor["setModel"]>[1],
  ) {
    await this.host(threadId).native.setModel(threadId, input);
  }
  override async setThinkingLevel(threadId: string, level: ThinkingLevel) {
    const native = this.host(threadId).native;
    if (level !== "max") return native.setThinkingLevel(threadId, level);
    if ((await native.getThread(threadId)).metadata.status === "running")
      throw new Error(
        "Stop the running task before changing its configuration.",
      );
    await native.sendMessage(threadId, {
      content: "/" + this.controlCommand + " thinking max",
    });
    const snapshot = await native.getThread(threadId);
    if (snapshot.lastError) throw new Error(snapshot.lastError);
  }
  override async renameThread(threadId: string, title: string) {
    await this.host(threadId).native.renameThread(threadId, title);
  }
  override async archiveThread(threadId: string) {
    this.archivedThreads.add(threadId);
    try {
      await this.host(threadId).native.archiveThread(threadId);
    } catch (error) {
      this.archivedThreads.delete(threadId);
      throw error;
    }
  }
  override async unarchiveThread(threadId: string) {
    const archived = this.archivedThreads.delete(threadId);
    try {
      await this.host(threadId).native.unarchiveThread(threadId);
    } catch (error) {
      if (archived) this.archivedThreads.add(threadId);
      throw error;
    }
  }
  override async deleteThread(threadId: string) {
    const host = this.host(threadId);
    await host.native.deleteThread(threadId);
    await host.native.dispose();
    for (const subscription of host.subscriptions) subscription.unsubscribe();
    this.hosts.delete(threadId);
    this.archivedThreads.delete(threadId);
    this.sources.clear(threadId);
  }
  override async respondToHostUiRequest(
    threadId: string,
    response: Parameters<PiThreadSupervisor["respondToHostUiRequest"]>[1],
  ) {
    await this.host(threadId).native.respondToHostUiRequest(threadId, response);
  }
  override async dispose() {
    for (const host of this.hosts.values()) {
      if (host.reloading) await host.reloading.catch(() => {});
      for (const subscription of host.subscriptions) subscription.unsubscribe();
      await host.native.dispose();
    }
    this.hosts.clear();
    await super.dispose();
  }
}
