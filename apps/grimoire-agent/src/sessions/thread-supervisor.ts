import { PiThreadSupervisor } from "@assistant-ui/react-pi/node";
import type {
  PiClientEvent,
  PiSendMessageInput,
  PiThreadMetadata,
  PiThreadSnapshot,
} from "@assistant-ui/react-pi";
import type { QueueInsertResult, ThinkingLevel } from "@grimoire/core";
import type { InputSources } from "./input-sources.js";
import { scopeModelRuntime } from "./scoped-model-runtime.js";

type NativeOptions = NonNullable<
  ConstructorParameters<typeof PiThreadSupervisor>[0]
>;
type ConfigureSession = NonNullable<NativeOptions["configureSession"]>;
type Options = Omit<NativeOptions, "configureSession"> & {
  configureSession?: (
    input: Parameters<ConfigureSession>[0],
    isCurrent?: () => boolean,
  ) => ReturnType<ConfigureSession>;
};
type Subscription = {
  listener: (event: PiClientEvent) => void;
  options?: { includeSnapshot?: boolean };
  unsubscribe: () => void;
};
type WaitingSend = { input: PiSendMessageInput; controller: AbortController };
type MessageQueue = Awaited<ReturnType<PiThreadSupervisor["clearQueue"]>>;
type ThreadHost = {
  native: PiThreadSupervisor;
  retire: () => void;
  dispose: () => Promise<void>;
  offset: number;
  sequence: number;
  subscriptions: Set<Subscription>;
  reloading?: Promise<void>;
  retiringNative?: PiThreadSupervisor;
  takingBack?: Promise<MessageQueue>;
  recoveredQueue?: MessageQueue;
  reconnect?: boolean;
  activeTools: Set<string>;
  stopObserving?: () => void;
  queueAction?: Promise<unknown>;
  pendingSend?: {
    native: PiThreadSupervisor;
    controller: AbortController;
    done: Promise<unknown>;
    prepared: () => boolean;
  };
  queueRevision: number;
  waitingSends: Set<WaitingSend>;
  settling?: Set<() => void>;
  cancelled?: boolean;
  cancelledError?: string;
  retryPending?: boolean;
  retryError?: string;
  lastAssistantError?: string;
};

/** Keep Pi's execution loop intact; scope native hosts so idle reloads never stop another chat. */
export class GrimoireThreadSupervisor extends PiThreadSupervisor {
  private readonly hosts = new Map<string, ThreadHost>();
  private readonly archivedThreads = new Set<string>();
  constructor(
    private readonly hostOptions: Options,
    private readonly sources: InputSources,
    private readonly controlCommand: string,
    private readonly checkpointAndDetach: (
      id: string,
      checkpoint?: boolean,
    ) => void,
    private readonly onCreateThread?: (id: string) => void,
    private readonly onCatalogChanged?: () => void,
    private readonly onCatalogStateChanged?: () => void,
  ) {
    super(hostOptions);
  }
  /** Read-only counters used by diagnostics and lifecycle baseline checks. */
  hostMetrics() {
    return {
      liveHosts: this.hosts.size,
      archivedHosts: this.archivedThreads.size,
      subscribedHosts: [...this.hosts.values()].filter(
        (host) => host.subscriptions.size > 0,
      ).length,
    };
  }
  private createNative() {
    let current = true;
    const modelRuntime = scopeModelRuntime(this.hostOptions.modelRuntime);
    const native = new PiThreadSupervisor({
      ...this.hostOptions,
      modelRuntime: modelRuntime.runtime,
      configureSession: (input) =>
        this.hostOptions.configureSession?.(input, () => current) ?? {},
    });
    return {
      native,
      dispose: async () => {
        try {
          await native.dispose();
        } finally {
          modelRuntime.dispose();
        }
      },
      retire: () => {
        current = false;
      },
    };
  }
  private host(threadId: string): ThreadHost {
    let host = this.hosts.get(threadId);
    if (!host) {
      host = {
        ...this.createNative(),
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
    const lastAssistant = [...snapshot.messages]
      .reverse()
      .find((message) => message.role === "assistant");
    const assistantError =
      lastAssistant &&
      "stopReason" in lastAssistant &&
      lastAssistant.stopReason === "error" &&
      "errorMessage" in lastAssistant
        ? String(lastAssistant.errorMessage)
        : undefined;
    // The transport may retain a failed attempt after Pi has recovered it.
    const recoveredError =
      snapshot.lastError &&
      snapshot.lastError === host.retryError &&
      !assistantError;
    const terminalError =
      !host.cancelled &&
      !host.retryPending &&
      !host.settling &&
      snapshot.metadata.status !== "running"
        ? assistantError
        : undefined;
    const cancelledRetry =
      host.cancelled &&
      snapshot.lastError &&
      snapshot.lastError === host.retryError;
    const cancelledError =
      cancelledRetry ||
      (host.cancelled &&
        lastAssistant &&
        "stopReason" in lastAssistant &&
        lastAssistant.stopReason === "aborted" &&
        (snapshot.lastError === "Request aborted" ||
          ("errorMessage" in lastAssistant &&
            snapshot.lastError === lastAssistant.errorMessage)));
    const seq =
      snapshot.seq === undefined ? undefined : host.offset + snapshot.seq;
    if (seq !== undefined) host.sequence = Math.max(host.sequence, seq);
    return {
      ...snapshot,
      ...(cancelledError || recoveredError || host.retryPending
        ? { lastError: undefined }
        : terminalError
          ? { lastError: terminalError }
          : {}),
      ...(seq === undefined ? {} : { seq }),
      metadata: {
        ...snapshot.metadata,
        ...(host.retryPending
          ? { status: "running" as const }
          : cancelledError || recoveredError
            ? {
                status:
                  snapshot.metadata.status === "running"
                    ? ("running" as const)
                    : ("idle" as const),
              }
            : terminalError
              ? { status: "failed" as const }
              : {}),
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
        if (
          host.cancelled &&
          event.type === "message_end" &&
          event.message.role === "assistant" &&
          "stopReason" in event.message &&
          event.message.stopReason === "aborted" &&
          "errorMessage" in event.message &&
          typeof event.message.errorMessage === "string"
        )
          host.cancelledError = event.message.errorMessage;
        // Pi's fire-and-forget custom-message entry reports its rejected abort
        // as an extension error after agent_end. An explicit Stop already owns it.
        if (
          host.cancelled &&
          event.type === "error" &&
          (event.error === "Request aborted" ||
            event.error === host.cancelledError)
        )
          return;
        if (
          event.type === "error" &&
          host.retryPending &&
          event.error === host.retryError
        )
          return;
        if (event.type === "agent_settled") {
          // Retry cancellation can settle without another low-level agent_end.
          // The live reducer needs a final end marker before this boundary.
          subscription.listener({
            type: "agent_end",
            threadId,
            seq,
            willRetry: false,
          });
        }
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
    const lease = this.createNative();
    const { native } = lease;
    try {
      const snapshot = await native.createThread({
        ...input,
        initialMessage: undefined,
      });
      this.onCreateThread?.(snapshot.metadata.id);
      const host = {
        ...lease,
        offset: 0,
        sequence: snapshot.seq ?? 0,
        subscriptions: new Set<Subscription>(),
        activeTools: new Set<string>(),
        queueRevision: 0,
        waitingSends: new Set<WaitingSend>(),
      };
      this.hosts.set(snapshot.metadata.id, host);
      this.onCatalogChanged?.();
      if (input?.initialMessage) {
        await this.sendMessage(snapshot.metadata.id, input.initialMessage);
        return this.getThread(snapshot.metadata.id);
      }
      return this.snapshot(snapshot.metadata.id, host, snapshot);
    } catch (error) {
      lease.retire();
      await lease.dispose();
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
                ? this.snapshot(
                    thread.id,
                    host,
                    await host.native.getThread(thread.id),
                  )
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
  /** Merge live host status and archived state into catalog entries without creating hosts. */
  async overlayCatalog<
    T extends {
      id: string;
      status: PiThreadMetadata["status"];
      archived?: boolean;
    },
  >(threads: T[]): Promise<T[]> {
    return Promise.all(
      threads.map(async (thread) => {
        const host = this.hosts.get(thread.id);
        let status = thread.status;
        if (host) {
          try {
            status = this.snapshot(
              thread.id,
              host,
              await host.native.getThread(thread.id),
            ).metadata.status;
          } catch {
            // A concurrently deleted session simply keeps its catalog status.
          }
        }
        return {
          ...thread,
          status,
          archived: this.archivedThreads.has(thread.id),
        };
      }),
    );
  }
  override async getThread(threadId: string): Promise<PiThreadSnapshot> {
    const host = this.host(threadId);
    this.reconnect(threadId, host);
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
    const native = host.native;
    host.stopObserving = native.subscribe(
      threadId,
      (event) => {
        if (host.native !== native) return;
        // Observers may precede clients that connected during a running task.
        if (typeof event.seq === "number")
          host.sequence = Math.max(host.sequence, host.offset + event.seq);
        if (
          event.type === "message_end" &&
          event.message.role === "assistant"
        ) {
          host.lastAssistantError =
            "stopReason" in event.message &&
            event.message.stopReason === "error" &&
            "errorMessage" in event.message
              ? String(event.message.errorMessage)
              : undefined;
        }
        if (event.type === "agent_end" && event.willRetry) {
          host.retryPending = true;
          host.retryError = host.lastAssistantError;
        } else if (
          event.type === "auto_retry_end" ||
          event.type === "agent_settled"
        )
          host.retryPending = false;
        if (event.type === "agent_start" || event.type === "agent_end")
          this.onCatalogStateChanged?.();
        if (event.type === "queue_update")
          this.sources.acceptQueued(threadId, event);
        if (event.type === "tool_execution_start")
          host.activeTools.add(event.toolCallId);
        else if (event.type === "tool_execution_end")
          host.activeTools.delete(event.toolCallId);
        else if (event.type === "agent_end") {
          host.activeTools.clear();
          if (!event.cancelledBeforeStart) host.settling ??= new Set();
        } else if (event.type === "agent_start") this.finishSettlement(host);
        // Pi relays this event after every agent_settled extension handler.
        // Starting earlier can enqueue an uncancellable deferred custom run.
        else if (event.type === "agent_settled") {
          this.finishSettlement(host);
          this.publishSettledError(threadId, host);
        }
      },
      { includeSnapshot: false },
    );
  }
  private publishSettledError(threadId: string, host: ThreadHost) {
    if (host.cancelled || !host.lastAssistantError) return;
    // The live reducer does not refresh on agent_settled. Deliver the final
    // native error at that same boundary, after retry and cancellation settle.
    for (const subscription of host.subscriptions) {
      try {
        subscription.listener({
          type: "error",
          threadId,
          seq: host.sequence,
          error: host.lastAssistantError,
        });
      } catch {
        // Match native delivery: one failing consumer cannot block the others.
      }
    }
  }
  private finishSettlement(host: ThreadHost) {
    const waiting = host.settling;
    host.settling = undefined;
    for (const resolve of waiting ?? []) resolve();
  }
  private invalidateQueue(host: ThreadHost) {
    host.queueRevision++;
    for (const waiting of host.waitingSends) waiting.controller.abort();
    host.waitingSends.clear();
    // Wake old input without marking the still-running settlement hooks finished.
    for (const resolve of host.settling ?? []) resolve();
    host.settling?.clear();
  }
  private async waitForHost(
    threadId: string,
    host: ThreadHost,
    revision: number,
  ) {
    for (;;) {
      if (revision !== host.queueRevision || this.archivedThreads.has(threadId))
        return false;
      if (host.reloading) {
        await host.reloading;
        continue;
      }
      if (!host.settling) return true;
      await new Promise<void>((resolve) => host.settling!.add(resolve));
    }
  }
  /** Native input hooks can finish after Stop, before Pi creates its active run. */
  abortIfCancelled(threadId: string, abort: () => void) {
    if (
      this.hosts.get(threadId)?.cancelled ||
      this.archivedThreads.has(threadId)
    )
      abort();
  }
  private async sendInput(
    threadId: string,
    host: ThreadHost,
    input: PiSendMessageInput,
    original = input.content,
    revision = host.queueRevision,
    onAccepted?: () => void,
    controller = new AbortController(),
  ) {
    while (host.reloading || host.settling) {
      if (!(await this.waitForHost(threadId, host, revision))) return false;
    }
    // No await between this cancellation check and the native send.
    if (revision !== host.queueRevision || this.archivedThreads.has(threadId))
      return false;
    this.reconnect(threadId, host);
    this.observeTools(threadId, host);
    host.cancelled = false;
    host.cancelledError = undefined;
    let prepared = false;
    let accepted = false;
    const native = host.native;
    const valid = () =>
      native === host.native &&
      revision === host.queueRevision &&
      !this.archivedThreads.has(threadId);
    const done = this.sources.send(
      threadId,
      original,
      () => native.sendMessage(threadId, input),
      valid,
      () => {
        accepted = true;
        onAccepted?.();
      },
      () => {
        prepared = true;
      },
    );
    const pending = {
      native,
      controller,
      done,
      prepared: () => prepared && !accepted,
    };
    host.pendingSend = pending;
    let abort: () => void = () => {};
    const cancelled = new Promise<false>((resolve) => {
      abort = () => resolve(false);
      pending.controller.signal.addEventListener("abort", abort, {
        once: true,
      });
    });
    try {
      const accepted = done.then(() => true);
      // Native abort cannot interrupt an arbitrary input hook. Release the host
      // queue independently; cancellation retires that hook's native session.
      if (!(await Promise.race([accepted, cancelled])) || !valid())
        return false;
    } finally {
      pending.controller.signal.removeEventListener("abort", abort);
      if (host.pendingSend === pending) host.pendingSend = undefined;
    }
    const snapshot = await native.getThread(threadId);
    if (!valid()) return false;
    this.sources.reconcile(threadId, snapshot.metadata.queuedMessages ?? []);
    return true;
  }
  /** Register input before asynchronous preparation so Stop invalidates it too. */
  override async sendMessage(
    threadId: string,
    input: PiSendMessageInput,
    prepare?: (valid: () => boolean) => Promise<void | boolean>,
  ) {
    const host = this.host(threadId);
    const revision = host.queueRevision;
    const waiting = { input, controller: new AbortController() };
    const valid = () =>
      !waiting.controller.signal.aborted &&
      revision === host.queueRevision &&
      !this.archivedThreads.has(threadId);
    host.waitingSends.add(waiting);
    try {
      await this.mutateQueue(threadId, async (host) => {
        if (!(await this.waitForHost(threadId, host, revision))) return false;
        if (
          revision !== host.queueRevision ||
          this.archivedThreads.has(threadId)
        )
          return false;
        if (prepare) {
          let abort: () => void = () => {};
          const cancelled = new Promise<false>((resolve) => {
            abort = () => resolve(false);
            waiting.controller.signal.addEventListener("abort", abort, {
              once: true,
            });
          });
          try {
            if (
              !valid() ||
              (await Promise.race([prepare(valid), cancelled])) === false
            )
              return false;
          } finally {
            waiting.controller.signal.removeEventListener("abort", abort);
          }
        }
        const sent = await this.sendInput(
          threadId,
          host,
          input,
          input.content,
          revision,
          () => host.waitingSends.delete(waiting),
          waiting.controller,
        );
        if (sent) this.onCatalogChanged?.();
        return sent;
      });
    } finally {
      host.waitingSends.delete(waiting);
    }
  }
  async insertQueue(threadId: string): Promise<QueueInsertResult> {
    const revision = this.host(threadId).queueRevision;
    const cancelled: QueueInsertResult = {
      status: "failed",
      recovered: { steering: [], followUp: [] },
    };
    return this.mutateQueue(threadId, async (host) => {
      if (!(await this.waitForHost(threadId, host, revision))) return cancelled;
      const snapshot = await host.native.getThread(threadId);
      if (revision !== host.queueRevision || this.archivedThreads.has(threadId))
        return cancelled;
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
        this.onCatalogChanged?.();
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
  private reload(
    host: ThreadHost,
    action: () => Promise<void>,
    afterPending = false,
  ) {
    if (host.reloading && !afterPending) return host.reloading;
    const task = (host.reloading?.catch(() => {}) ?? Promise.resolve())
      .then(action)
      .finally(() => {
        if (host.reloading === task) host.reloading = undefined;
      });
    host.reloading = task;
    return task;
  }
  private reconnect(threadId: string, host: ThreadHost) {
    if (!host.reconnect) return;
    host.reconnect = false;
    for (const subscription of host.subscriptions) {
      subscription.unsubscribe();
      this.attach(threadId, host, subscription, true);
    }
  }
  private async resetNative(
    threadId: string,
    host: ThreadHost,
    checkpoint = true,
    pending?: ThreadHost["pendingSend"],
  ) {
    this.checkpointAndDetach(threadId, checkpoint);
    this.finishSettlement(host);
    for (const subscription of host.subscriptions) subscription.unsubscribe();
    host.stopObserving?.();
    host.stopObserving = undefined;
    host.activeTools.clear();
    host.retryPending = false;
    host.retryError = undefined;
    host.lastAssistantError = undefined;
    await this.disposeNative(host, pending);
    Object.assign(host, this.createNative());
    host.retiringNative = undefined;
    host.reconnect = false;
    host.offset = Math.max(host.sequence, host.offset) + 1;
  }
  private async disposeNative(
    host: ThreadHost,
    pending?: ThreadHost["pendingSend"],
  ) {
    const { native, dispose } = host;
    host.retire();
    if (pending?.native === native) {
      // Keep the cancelled context usable for its final before_agent_start abort,
      // including auth that resumes after input hooks. It no longer owns bindings.
      void pending.done.catch(() => {}).then(dispose);
    } else await dispose();
  }
  private async replaceNative(
    threadId: string,
    host: ThreadHost,
    eager: boolean,
    pending?: ThreadHost["pendingSend"],
  ) {
    await this.resetNative(threadId, host, true, pending);
    const ready = eager
      ? new Promise<void>((resolve, reject) => {
          const unsubscribe = host.native.subscribe(threadId, (event) => {
            if (event.type === "snapshot" || event.type === "error") {
              unsubscribe();
              if (event.type === "error") reject(new Error(event.error));
              else resolve();
            }
          });
        })
      : undefined;
    for (const subscription of host.subscriptions)
      this.attach(threadId, host, subscription, true);
    try {
      await ready;
      this.observeTools(threadId, host);
    } catch (error) {
      // A failed subscribe is not retried by Pi. Discard any partial bindings
      // and reconnect the existing clients on the next explicit access.
      await this.resetNative(threadId, host, false);
      host.reconnect = true;
      throw error;
    }
  }
  async reloadThread(threadId: string): Promise<void> {
    const host = this.host(threadId);
    return this.reload(host, async () => {
      if (host.pendingSend)
        throw new Error(
          "Stop the pending input before reloading integrations.",
        );
      const snapshot = await host.native.getThread(threadId);
      if (snapshot.metadata.status === "running")
        throw new Error("Stop the running task before reloading integrations.");
      host.sequence = Math.max(
        host.sequence,
        host.offset + (snapshot.seq ?? 0),
      );
      await this.replaceNative(threadId, host, true);
    });
  }
  override async cancelRun(threadId: string) {
    const host = this.hosts.get(threadId);
    if (host) {
      host.cancelled = true;
      host.cancelledError = undefined;
      host.retryPending = false;
      this.invalidateQueue(host);
    }
    const pending = host?.pendingSend;
    if (host && pending && !host.reloading) {
      if (pending.prepared()) host.retiringNative = pending.native;
      const retiring = this.reload(host, async () => {
        const cancelling = pending.native.cancelRun(threadId);
        if (pending.prepared()) void cancelling.catch(() => {});
        else await cancelling;
        await this.replaceNative(threadId, host, false, pending);
      });
      pending.controller.abort();
      await retiring;
    } else {
      pending?.controller.abort();
      // The replacement owns this unstarted native even after pendingSend is
      // released. Repeated Stop/archive must not wait on its old startup hook.
      if (!host || host.retiringNative !== host.native)
        await host?.native.cancelRun(threadId);
    }
  }
  override async clearQueue(threadId: string) {
    const host = this.host(threadId);
    // Serialize recovery ownership without waiting for the execution/input queue.
    while (host.takingBack) await host.takingBack.catch(() => {});
    const task = this.takeBackQueue(threadId, host);
    host.takingBack = task;
    try {
      return await task;
    } finally {
      if (host.takingBack === task) host.takingBack = undefined;
    }
  }
  private async takeBackQueue(threadId: string, host: ThreadHost) {
    const waiting = [...host.waitingSends];
    const pending = host.pendingSend;
    const native = host.native;
    const previous = host.recoveredQueue;
    const held: MessageQueue = { steering: [], followUp: [] };
    for (const { input } of waiting)
      (input.streamingBehavior === "steer"
        ? held.steering
        : held.followUp
      ).push(input.content);
    const recover = (cleared: MessageQueue): MessageQueue => ({
      steering: [
        ...(previous?.steering ?? []),
        ...cleared.steering,
        ...held.steering,
      ],
      followUp: [
        ...(previous?.followUp ?? []),
        ...cleared.followUp,
        ...held.followUp,
      ],
    });
    // This detached draft is never dispatched. Keep it until the entire take-back
    // succeeds, including a replacement that can fail while loading resources.
    host.recoveredQueue = recover({ steering: [], followUp: [] });
    // Once input has passed the final hook, auth/startup can only be revoked
    // safely on its own native instance. Retire it before accepting fresh work.
    this.invalidateQueue(host);
    const takingBack = native.clearQueue(threadId).then((cleared) => {
      const original = this.sources.originalQueue(threadId, cleared);
      this.sources.clear(threadId);
      return original;
    });
    let retirement: Promise<void> | undefined;
    if (
      pending?.prepared() &&
      waiting.some((entry) => entry.controller === pending.controller)
    ) {
      host.retiringNative = native;
      retirement = this.reload(
        host,
        async () => {
          await takingBack;
          if (host.native === native)
            await this.replaceNative(threadId, host, true, pending);
        },
        true,
      );
    }
    const [original] = await Promise.all([
      takingBack.then((cleared) => {
        const original = recover(cleared);
        host.recoveredQueue = original;
        return original;
      }),
      retirement,
    ]);
    host.recoveredQueue = undefined;
    return original;
  }
  override async setModel(
    threadId: string,
    input: Parameters<PiThreadSupervisor["setModel"]>[1],
    valid?: () => boolean,
  ) {
    const host = this.host(threadId);
    while (host.reloading) await host.reloading;
    const apply = async () => {
      if (valid && !valid()) return;
      await host.native.getThread(threadId);
      if (valid && !valid()) return;
      await host.native.setModel(threadId, input);
    };
    // Native model changes can await auth and then mutate the session. Unlike a
    // read-only scan, an already-started change must finish before fresh input.
    if (valid) await this.reload(host, apply);
    else await apply();
  }
  override async setThinkingLevel(threadId: string, level: ThinkingLevel) {
    const host = this.host(threadId);
    while (host.reloading) await host.reloading;
    const native = host.native;
    if (level !== "max") return native.setThinkingLevel(threadId, level);
    await native.sendMessage(threadId, {
      content: "/" + this.controlCommand + " thinking max",
    });
    const snapshot = await native.getThread(threadId);
    if (snapshot.lastError) throw new Error(snapshot.lastError);
  }
  override async renameThread(threadId: string, title: string) {
    await this.host(threadId).native.renameThread(threadId, title);
    this.onCatalogChanged?.();
  }
  override async archiveThread(threadId: string) {
    const archived = this.archivedThreads.has(threadId);
    this.archivedThreads.add(threadId);
    try {
      await this.cancelRun(threadId);
      await this.host(threadId).native.archiveThread(threadId);
      this.onCatalogChanged?.();
    } catch (error) {
      if (!archived) this.archivedThreads.delete(threadId);
      throw error;
    }
  }
  override async unarchiveThread(threadId: string) {
    const archived = this.archivedThreads.delete(threadId);
    try {
      await this.host(threadId).native.unarchiveThread(threadId);
      this.onCatalogChanged?.();
    } catch (error) {
      if (archived) this.archivedThreads.add(threadId);
      throw error;
    }
  }
  override async deleteThread(threadId: string) {
    const host = this.host(threadId);
    await this.cancelRun(threadId);
    if (host.reloading) await host.reloading.catch(() => {});
    this.invalidateQueue(host);
    this.checkpointAndDetach(threadId);
    await host.native.deleteThread(threadId);
    host.stopObserving?.();
    this.finishSettlement(host);
    await host.dispose();
    host.retire();
    for (const subscription of host.subscriptions) subscription.unsubscribe();
    this.hosts.delete(threadId);
    this.archivedThreads.delete(threadId);
    this.sources.clear(threadId);
    this.onCatalogChanged?.();
  }
  override async respondToHostUiRequest(
    threadId: string,
    response: Parameters<PiThreadSupervisor["respondToHostUiRequest"]>[1],
  ) {
    await this.host(threadId).native.respondToHostUiRequest(threadId, response);
  }
  override async dispose() {
    for (const [id, host] of this.hosts) {
      const pending = host.pendingSend;
      this.invalidateQueue(host);
      pending?.controller.abort();
      if (host.reloading) await host.reloading.catch(() => {});
      if (host.queueAction) await host.queueAction.catch(() => {});
      this.checkpointAndDetach(id);
      host.stopObserving?.();
      this.finishSettlement(host);
      for (const subscription of host.subscriptions) subscription.unsubscribe();
      await host.native.cancelRun(id);
      await this.disposeNative(host, pending);
    }
    this.hosts.clear();
    await super.dispose();
  }
}
