import { PiThreadSupervisor } from "@assistant-ui/react-pi/node";
import type {
  PiClientEvent,
  PiSendMessageInput,
  PiThreadSnapshot,
} from "@assistant-ui/react-pi";
import type { QueueInsertResult, ThinkingLevel } from "@grimoire/core";
import type { InputSources } from "./input-sources.js";

type Options = ConstructorParameters<typeof PiThreadSupervisor>[0];
type Subscription = {
  listener: (event: PiClientEvent) => void;
  options?: { includeSnapshot?: boolean };
  unsubscribe: () => void;
};
type WaitingSend = { input: PiSendMessageInput };
type ThreadHost = {
  native: PiThreadSupervisor;
  offset: number;
  sequence: number;
  subscriptions: Set<Subscription>;
  reloading?: Promise<void>;
  activeTools: Set<string>;
  stopObserving?: () => void;
  queueAction?: Promise<unknown>;
  queueRevision: number;
  waitingSends: Set<WaitingSend>;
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
        activeTools: new Set(),
        queueRevision: 0,
        waitingSends: new Set<WaitingSend>(),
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
        activeTools: new Set<string>(),
        queueRevision: 0,
        waitingSends: new Set<WaitingSend>(),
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
  private mutateQueue<T>(
    threadId: string,
    action: (host: ThreadHost) => Promise<T>,
  ): Promise<T> {
    const host = this.host(threadId);
    const task = (host.queueAction ?? Promise.resolve())
      .catch(() => {})
      .then(() => action(host));
    host.queueAction = task;
    return task.finally(() => {
      if (host.queueAction === task) host.queueAction = undefined;
    });
  }
  private observeTools(threadId: string, host: ThreadHost) {
    if (host.stopObserving) return;
    host.stopObserving = host.native.subscribe(
      threadId,
      (event) => {
        if (event.type === "tool_execution_start")
          host.activeTools.add(event.toolCallId);
        else if (event.type === "tool_execution_end")
          host.activeTools.delete(event.toolCallId);
        else if (event.type === "agent_end") host.activeTools.clear();
      },
      { includeSnapshot: false },
    );
  }
  private async sendInput(
    threadId: string,
    host: ThreadHost,
    input: PiSendMessageInput,
    original = input.content,
    revision = host.queueRevision,
    beforeSend?: () => void,
  ) {
    if (host.reloading) await host.reloading;
    if (revision !== host.queueRevision) return false;
    this.observeTools(threadId, host);
    beforeSend?.();
    await this.sources.send(threadId, original, () =>
      host.native.sendMessage(threadId, input),
    );
    this.sources.reconcile(
      threadId,
      (await host.native.getThread(threadId)).metadata.queuedMessages ?? [],
    );
    return true;
  }
  override async sendMessage(threadId: string, input: PiSendMessageInput) {
    const host = this.host(threadId);
    const revision = host.queueRevision;
    const waiting = { input };
    host.waitingSends.add(waiting);
    try {
      await this.mutateQueue(threadId, (host) =>
        this.sendInput(threadId, host, input, input.content, revision, () =>
          host.waitingSends.delete(waiting),
        ),
      );
    } finally {
      host.waitingSends.delete(waiting);
    }
  }
  async insertQueue(threadId: string): Promise<QueueInsertResult> {
    return this.mutateQueue(threadId, async (host) => {
      if (host.reloading) await host.reloading;
      const revision = host.queueRevision;
      const snapshot = await host.native.getThread(threadId);
      const cleared = await host.native.clearQueue(threadId);
      const original = this.sources.originalQueue(threadId, cleared);
      this.sources.clear(threadId);
      const content = [...cleared.steering, ...cleared.followUp].join("\n\n");
      if (!content) return { status: "empty" };
      try {
        if (revision !== host.queueRevision)
          return { status: "failed", recovered: original };
        const interrupt =
          cleared.followUp.length > 0 &&
          snapshot.metadata.status === "running" &&
          host.activeTools.size === 0;
        // No await between the tool check and abort: an executing tool must never be cancelled here.
        if (interrupt) await host.native.cancelRun(threadId);
        if (revision !== host.queueRevision)
          return { status: "failed", recovered: original };
        const sent = await this.sendInput(
          threadId,
          host,
          { content, streamingBehavior: "steer" },
          [...original.steering, ...original.followUp].join("\n\n"),
          revision,
        );
        if (!sent) return { status: "failed", recovered: original };
        return { status: interrupt ? "interrupted" : "queued" };
      } catch {
        return { status: "failed", recovered: original };
      }
    });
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
      host.stopObserving?.();
      host.stopObserving = undefined;
      host.activeTools.clear();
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
    const host = this.hosts.get(threadId);
    if (!host) return;
    host.queueRevision++;
    host.waitingSends.clear();
    await host.native.cancelRun(threadId);
  }
  override async clearQueue(threadId: string) {
    const host = this.host(threadId);
    host.queueRevision++;
    const waiting = [...host.waitingSends];
    host.waitingSends.clear();
    const cleared = await host.native.clearQueue(threadId);
    const original = this.sources.originalQueue(threadId, cleared);
    this.sources.clear(threadId);
    for (const { input } of waiting) {
      const lane =
        input.streamingBehavior === "steer"
          ? original.steering
          : original.followUp;
      lane.push(input.content);
    }
    return original;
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
    host.stopObserving?.();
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
      if (host.queueAction) await host.queueAction.catch(() => {});
      host.stopObserving?.();
      for (const subscription of host.subscriptions) subscription.unsubscribe();
      await host.native.dispose();
    }
    this.hosts.clear();
    await super.dispose();
  }
}
