import { PiThreadSupervisor } from "@assistant-ui/react-pi/node";
import type {
  PiClientEvent,
  PiSendMessageInput,
  PiThreadMetadata,
  PiThreadSnapshot,
} from "@assistant-ui/react-pi";
import {
  thinkingLevelSchema,
  type QueueInsertResult,
  type ThinkingLevel,
} from "@grimoire/core";
import type { InputSources } from "./input-sources.js";
import type { CompactionOutcome } from "../integrations/session-integrations.js";
import { scopeModelRuntime } from "./scoped-model-runtime.js";
import { existsSync } from "node:fs";
import {
  assistantTerminalError,
  projectSnapshot,
} from "./snapshot-projector.js";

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
type HostState = "active" | "idle" | "evicting" | "disposed";
type ThreadHost = {
  native: PiThreadSupervisor;
  retire: () => void;
  dispose: () => Promise<void>;
  state: HostState;
  activeOps: number;
  idleSince: number;
  persisted: boolean;
  sessionFile?: string;
  lastKnownStatus: PiThreadMetadata["status"];
  retainedError?: string;
  evicting?: Promise<void>;
  retirePending?: boolean;
  offset: number;
  sequence: number;
  subscriptions: Set<Subscription>;
  reloading?: Promise<void>;
  integrationReload?: Promise<void>;
  manualCompaction?: AbortController;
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

type RetiredMeta = {
  sequenceOffset: number;
  terminalError?: string;
};

type EvictionOptions = {
  /** Idle hosts older than this may be released. Disabled when Infinity. */
  hostIdleTtlMs?: number;
  /** Called whenever a host becomes idle so app-level quotas can run. */
  onHostIdle?: () => void;
};

const DEFAULT_HOST_IDLE_TTL_MS = 30 * 60_000;

/** Keep Pi's execution loop intact; scope native hosts so idle reloads never stop another chat. */
export class GrimoireThreadSupervisor extends PiThreadSupervisor {
  private readonly hosts = new Map<string, ThreadHost>();
  private readonly archivedThreads = new Set<string>();
  /** Lightweight projection kept after a host is evicted. */
  private readonly retired = new Map<string, RetiredMeta>();
  private evictedTotal = 0;
  private readonly hostIdleTtlMs: number;
  private sweepTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;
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
    private eviction: EvictionOptions = {},
  ) {
    super(hostOptions);
    this.hostIdleTtlMs = eviction.hostIdleTtlMs ?? DEFAULT_HOST_IDLE_TTL_MS;
  }
  /** Read-only counters used by diagnostics and lifecycle baseline checks. */
  hostMetrics() {
    const live = [...this.hosts.values()].filter(
      (host) => host.state !== "evicting" && host.state !== "disposed",
    );
    return {
      liveHosts: live.length,
      archivedHosts: this.archivedThreads.size,
      subscribedHosts: live.filter((host) => host.subscriptions.size > 0)
        .length,
      evictedHostsTotal: this.evictedTotal,
    };
  }
  private evictable(threadId: string, host: ThreadHost) {
    if (this.disposed || host.state !== "idle" || host.activeOps !== 0)
      return false;
    if (host.recoveredQueue !== undefined) return false;
    if (
      host.subscriptions.size ||
      host.waitingSends.size ||
      host.activeTools.size
    )
      return false;
    if (
      host.pendingSend ||
      host.reloading ||
      host.queueAction ||
      host.takingBack ||
      host.retryPending ||
      host.settling ||
      host.evicting ||
      host.retirePending
    )
      return false;
    const persisted =
      host.persisted ||
      (host.sessionFile !== undefined && existsSync(host.sessionFile));
    if (!persisted) return false;
    if (host.lastKnownStatus === "running") return false;
    return this.hosts.get(threadId) === host;
  }
  /** Synchronously list evictable hosts ordered by least recent idle start. */
  evictableHosts(now = Date.now(), ignoreTtl = false) {
    const result: Array<{ threadId: string; idleSince: number }> = [];
    for (const [threadId, host] of this.hosts) {
      if (!this.evictable(threadId, host)) continue;
      if (
        !ignoreTtl &&
        now - host.idleSince < this.hostIdleTtlMs &&
        this.hostIdleTtlMs !== 0
      )
        continue;
      result.push({ threadId, idleSince: host.idleSince });
    }
    return result.sort((left, right) => left.idleSince - right.idleSince);
  }
  /** Evict least-recently-used idle hosts beyond the given count. */
  async enforceHostLimit(limit: number): Promise<number> {
    let evicted = 0;
    let live = this.hostMetrics().liveHosts;
    for (const { threadId } of this.evictableHosts(0, true)) {
      if (live <= limit) break;
      if (await this.evictHost(threadId)) {
        live--;
        evicted++;
      }
    }
    return evicted;
  }
  /** Evict one idle host after re-checking safety invariants. */
  async evictHost(threadId: string): Promise<boolean> {
    const host = this.hosts.get(threadId);
    if (!host || !this.evictable(threadId, host)) return false;
    host.state = "evicting";
    let teardown = false;
    const run = (async () => {
      let snapshot: PiThreadSnapshot;
      try {
        snapshot = await host.native.getThread(threadId);
      } catch {
        host.state = "idle";
        return false;
      }
      host.lastKnownStatus = snapshot.metadata.status;
      if (
        snapshot.metadata.status === "running" ||
        host.subscriptions.size > 0 ||
        host.activeOps > 0 ||
        host.recoveredQueue !== undefined ||
        host.waitingSends.size > 0 ||
        host.pendingSend ||
        host.activeTools.size > 0 ||
        host.reloading ||
        host.queueAction ||
        host.takingBack ||
        host.retryPending ||
        host.settling
      ) {
        host.state = "idle";
        host.idleSince = Date.now();
        return false;
      }
      const assistantError = assistantTerminalError(snapshot);
      teardown = true;
      this.checkpointAndDetach(threadId, true);
      host.stopObserving?.();
      host.stopObserving = undefined;
      host.activeTools.clear();
      host.retryPending = false;
      host.retryError = undefined;
      host.lastAssistantError = undefined;
      this.finishSettlement(host);
      for (const subscription of host.subscriptions) subscription.unsubscribe();
      host.subscriptions.clear();
      host.retirePending = true;
      try {
        await host.dispose();
      } finally {
        host.retire();
        host.retirePending = undefined;
      }
      host.state = "disposed";
      if (this.hosts.get(threadId) === host) this.hosts.delete(threadId);
      this.retired.set(threadId, {
        sequenceOffset: Math.max(host.sequence, host.offset) + 1,
        ...(assistantError ? { terminalError: assistantError } : {}),
      });
      this.evictedTotal++;
      this.onCatalogStateChanged?.();
      return true;
    })();
    host.evicting = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await run;
    } catch {
      if (teardown) {
        host.state = "disposed";
        if (this.hosts.get(threadId) === host) this.hosts.delete(threadId);
      } else {
        host.state = "idle";
      }
      return false;
    } finally {
      host.evicting = undefined;
    }
  }
  /** Evict every idle host whose idle window exceeds the TTL. */
  async sweepIdleHosts(now = Date.now()): Promise<number> {
    let evicted = 0;
    for (const { threadId } of this.evictableHosts(now))
      if (await this.evictHost(threadId)) evicted++;
    if (this.sweepTimer) {
      clearTimeout(this.sweepTimer);
      this.sweepTimer = undefined;
    }
    // Idle hosts that have not reached the TTL yet still need a future sweep.
    if (!this.disposed && this.hosts.size > 0) this.scheduleSweep();
    return evicted;
  }
  private scheduleSweep() {
    if (
      this.disposed ||
      !Number.isFinite(this.hostIdleTtlMs) ||
      this.sweepTimer
    )
      return;
    const delay = Math.max(
      1_000,
      Math.min(this.hostIdleTtlMs || 1_000, 60_000),
    );
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = undefined;
      void this.sweepIdleHosts().catch(() => undefined);
    }, delay);
    this.sweepTimer.unref?.();
  }
  private markIdle(host: ThreadHost) {
    if (this.disposed || host.activeOps !== 0 || host.state !== "active")
      return;
    host.state = "idle";
    host.idleSince = Date.now();
    this.scheduleSweep();
    this.eviction.onHostIdle?.();
  }
  /** Serialize every async entry behind a host lease and rebuild after eviction. */
  private async withHostLease<T>(
    threadId: string,
    action: (host: ThreadHost) => Promise<T>,
  ): Promise<T> {
    for (;;) {
      const existing = this.hosts.get(threadId);
      if (existing?.state === "evicting") {
        await existing.evicting?.catch(() => undefined);
        continue;
      }
      const host = this.host(threadId);
      if (host.state === "evicting") {
        await host.evicting?.catch(() => undefined);
        continue;
      }
      host.activeOps++;
      host.state = "active";
      try {
        return await action(host);
      } finally {
        host.activeOps--;
        this.markIdle(host);
      }
    }
  }
  private trackSnapshot(host: ThreadHost, snapshot: PiThreadSnapshot) {
    host.lastKnownStatus = snapshot.metadata.status;
    if (snapshot.metadata.sessionFile)
      host.sessionFile = snapshot.metadata.sessionFile;
    if (
      snapshot.metadata.sessionFile &&
      existsSync(snapshot.metadata.sessionFile)
    )
      host.persisted = true;
    if (snapshot.metadata.messageCount && snapshot.metadata.messageCount > 0)
      host.persisted = true;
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
      const retired = this.retired.get(threadId);
      host = {
        ...this.createNative(),
        state: "idle",
        activeOps: 0,
        idleSince: Date.now(),
        persisted: false,
        lastKnownStatus: "idle",
        ...(retired?.terminalError
          ? { retainedError: retired.terminalError }
          : {}),
        offset: retired?.sequenceOffset ?? 0,
        sequence: retired?.sequenceOffset ?? 0,
        subscriptions: new Set(),
        activeTools: new Set(),
        queueRevision: 0,
        waitingSends: new Set<WaitingSend>(),
      };
      this.hosts.set(threadId, host);
      this.scheduleSweep();
    }
    return host;
  }
  private snapshot(
    threadId: string,
    host: ThreadHost,
    snapshot: PiThreadSnapshot,
  ): PiThreadSnapshot {
    const { snapshot: projected, terminalError } = projectSnapshot(
      {
        archived: this.archivedThreads.has(threadId),
        cancelled: host.cancelled,
        retryPending: host.retryPending,
        retryError: host.retryError,
        retainedError: host.retainedError,
        settling: host.settling,
        offset: host.offset,
        sequence: host.sequence,
      },
      snapshot,
    );
    host.sequence = Math.max(host.sequence, projected.seq ?? host.sequence);
    if (terminalError) host.retainedError = terminalError;
    this.trackSnapshot(host, snapshot);
    return projected;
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
    let createdId: string | undefined;
    try {
      const snapshot = await native.createThread({
        ...input,
        initialMessage: undefined,
      });
      createdId = snapshot.metadata.id;
      this.onCreateThread?.(snapshot.metadata.id);
      const host: ThreadHost = {
        ...lease,
        state: "idle",
        activeOps: 0,
        idleSince: Date.now(),
        persisted:
          (Boolean(snapshot.metadata.sessionFile) &&
            existsSync(snapshot.metadata.sessionFile!)) ||
          (snapshot.metadata.messageCount ?? 0) > 0,
        ...(snapshot.metadata.sessionFile
          ? { sessionFile: snapshot.metadata.sessionFile }
          : {}),
        lastKnownStatus: snapshot.metadata.status,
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
      if (createdId && this.hosts.get(createdId)?.native === native) {
        this.hosts.delete(createdId);
        this.onCatalogChanged?.();
      }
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
              const live =
                host && host.state !== "evicting" && host.state !== "disposed"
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
        if (host && host.state !== "evicting" && host.state !== "disposed") {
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
    return this.withHostLease(threadId, async (host) => {
      this.reconnect(threadId, host);
      const native = host.native;
      const snapshot = await native.getThread(threadId);
      if (native !== host.native) return this.getThread(threadId);
      return this.snapshot(threadId, host, snapshot);
    });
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
        if (event.type === "agent_start") {
          host.lastKnownStatus = "running";
          this.onCatalogStateChanged?.();
        } else if (event.type === "agent_end" && event.willRetry) {
          host.lastKnownStatus = "running";
        }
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
          host.lastKnownStatus = host.retryPending ? "running" : "idle";
          this.onCatalogStateChanged?.();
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
    const effectiveInput =
      !input.streamingBehavior &&
      !host.cancelled &&
      (host.lastKnownStatus === "running" || host.retryPending)
        ? { ...input, streamingBehavior: "followUp" as const }
        : input;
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
      () => native.sendMessage(threadId, effectiveInput),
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
    this.trackSnapshot(host, snapshot);
    this.sources.reconcile(threadId, snapshot.metadata.queuedMessages ?? []);
    return true;
  }
  /** Register input before asynchronous preparation so Stop invalidates it too. */
  override async sendMessage(
    threadId: string,
    input: PiSendMessageInput,
    prepare?: (valid: () => boolean) => Promise<void | boolean>,
  ) {
    return this.withHostLease(threadId, (host) =>
      this.sendMessageOnHost(threadId, host, input, prepare),
    );
  }
  private async sendMessageOnHost(
    threadId: string,
    host: ThreadHost,
    input: PiSendMessageInput,
    prepare?: (valid: () => boolean) => Promise<void | boolean>,
  ) {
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
        if (sent) {
          host.retainedError = undefined;
          this.onCatalogChanged?.();
        }
        return sent;
      });
    } finally {
      host.waitingSends.delete(waiting);
    }
  }
  async insertQueue(threadId: string): Promise<QueueInsertResult> {
    return this.withHostLease(threadId, (host) =>
      this.insertQueueOnHost(threadId, host),
    );
  }
  private async insertQueueOnHost(
    threadId: string,
    leased: ThreadHost,
  ): Promise<QueueInsertResult> {
    const revision = leased.queueRevision;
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
    const subscription = { listener, options, unsubscribe: () => {} };
    let attached: ThreadHost | undefined;
    let cancelled = false;
    const attachTo = (target: ThreadHost) => {
      if (
        cancelled ||
        target.state === "evicting" ||
        target.state === "disposed"
      )
        return;
      attached = target;
      target.subscriptions.add(subscription);
      // Holding a subscription keeps the host active and out of eviction.
      target.activeOps++;
      target.state = "active";
      this.attach(threadId, target, subscription);
    };
    const host = this.host(threadId);
    if (host.state === "evicting") {
      const evicting = host.evicting ?? Promise.resolve();
      void evicting.then(() => {
        if (cancelled) return;
        const fresh = this.host(threadId);
        if (fresh.state === "evicting")
          void (fresh.evicting ?? Promise.resolve()).then(() =>
            attachTo(this.host(threadId)),
          );
        else attachTo(fresh);
      });
    } else attachTo(host);
    return () => {
      cancelled = true;
      if (!attached) return;
      attached.subscriptions.delete(subscription);
      subscription.unsubscribe();
      attached.activeOps = Math.max(0, attached.activeOps - 1);
      this.markIdle(attached);
    };
  }
  private enqueueReload(host: ThreadHost, action: () => Promise<void>) {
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
    host.lastKnownStatus = "idle";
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
    thinkingLevel?: ThinkingLevel,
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
      // Pi skips session thinking recovery when no messages have been sent yet.
      if (eager && thinkingLevel && thinkingLevel !== "off") {
        const current = await host.native.getThread(threadId);
        if (
          current.messages.length === 0 &&
          current.metadata.config?.thinkingLevel !== thinkingLevel
        )
          await this.applyThinkingLevel(host, threadId, thinkingLevel);
      }
      this.observeTools(threadId, host);
    } catch (error) {
      // A failed subscribe is not retried by Pi. Discard any partial bindings
      // and reconnect the existing clients on the next explicit access.
      await this.resetNative(threadId, host, false);
      host.reconnect = true;
      throw error;
    }
  }
  async compactThread(
    threadId: string,
    refreshCredentials: (signal: AbortSignal) => Promise<void>,
    runtimeAction: () => (() => Promise<CompactionOutcome>) | undefined,
  ): Promise<CompactionOutcome> {
    return this.withHostLease(threadId, async (host) => {
      if (
        this.archivedThreads.has(threadId) ||
        host.reloading ||
        host.queueAction ||
        host.takingBack ||
        host.recoveredQueue ||
        host.retryPending ||
        host.settling
      )
        return "busy";
      const revision = host.queueRevision;
      const native = host.native;
      let result: CompactionOutcome = "cancelled";
      const compaction = new AbortController();
      const { signal } = compaction;
      host.manualCompaction = compaction;
      try {
        // Use the host's exclusive configuration slot so new input and model
        // changes cannot race Pi's native compact(), which starts with abort().
        await this.enqueueReload(host, async () => {
          const valid = () =>
            !this.disposed &&
            !signal.aborted &&
            native === host.native &&
            revision === host.queueRevision &&
            !this.archivedThreads.has(threadId);
          if (!valid()) return;
          // Credential refresh is shared. Stop only this chat's wait for it.
          const cancelled = new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          await Promise.race([refreshCredentials(signal), cancelled]);
          if (!valid()) return;
          if (!runtimeAction()) {
            let unsubscribe: (() => void) | undefined;
            const ready = new Promise<void>((resolve) => {
              unsubscribe = native.subscribe(threadId, (event) => {
                if (event.type !== "snapshot" && event.type !== "error") return;
                unsubscribe?.();
                resolve();
              });
            });
            await Promise.race([ready, cancelled]);
            unsubscribe?.();
          }
          if (!valid()) return;
          // Only abort Pi once this request owns the native compaction.
          const onAbort = () => {
            void native.cancelRun(threadId).catch(() => {});
          };
          signal.addEventListener("abort", onAbort, { once: true });
          try {
            result = await (runtimeAction()?.() ?? "failed");
          } finally {
            signal.removeEventListener("abort", onAbort);
          }
          // A subscriber joining mid-compaction sees "running" in its snapshot.
          // Pi's compaction_end clears the compaction flag but not that status.
          if (result === "busy" || !host.subscriptions.size || this.disposed)
            return;
          const current = await native
            .getThread(threadId)
            .catch(() => undefined);
          if (!current || native !== host.native) return;
          const snapshot = this.snapshot(threadId, host, current);
          for (const subscription of host.subscriptions) {
            try {
              subscription.listener({
                type: "snapshot",
                threadId,
                seq: snapshot.seq ?? host.sequence,
                snapshot,
              });
            } catch {
              // A disconnected consumer must not change the compaction result.
            }
          }
        });
        return result;
      } finally {
        host.manualCompaction = undefined;
      }
    });
  }
  async cancelCompaction(threadId: string) {
    this.hosts.get(threadId)?.manualCompaction?.abort();
  }
  async reloadThread(threadId: string): Promise<void> {
    return this.withHostLease(threadId, async (host) => {
      // Only integration reloads can satisfy another integration reload.
      if (host.integrationReload) return host.integrationReload;
      host.integrationReload = this.enqueueReload(host, async () => {
        if (host.pendingSend)
          throw new Error(
            "Stop the pending input before reloading integrations.",
          );
        const snapshot = await host.native.getThread(threadId);
        if (snapshot.metadata.status === "running")
          throw new Error(
            "Stop the running task before reloading integrations.",
          );
        host.sequence = Math.max(
          host.sequence,
          host.offset + (snapshot.seq ?? 0),
        );
        const previousThinking = thinkingLevelSchema.safeParse(
          snapshot.metadata.config?.thinkingLevel,
        );
        await this.replaceNative(
          threadId,
          host,
          true,
          undefined,
          previousThinking.success ? previousThinking.data : undefined,
        );
      });
      try {
        await host.integrationReload;
      } finally {
        host.integrationReload = undefined;
      }
    });
  }
  override async cancelRun(threadId: string) {
    const existing = this.hosts.get(threadId);
    if (!existing) return;
    if (existing.state === "evicting") {
      await existing.evicting?.catch(() => undefined);
      return;
    }
    return this.withHostLease(threadId, async (host) => {
      host.cancelled = true;
      host.cancelledError = undefined;
      host.retryPending = false;
      this.invalidateQueue(host);
      const pending = host.pendingSend;
      if (pending && !host.reloading) {
        if (pending.prepared()) host.retiringNative = pending.native;
        const retiring = this.enqueueReload(host, async () => {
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
        if (host.retiringNative !== host.native)
          await host.native.cancelRun(threadId);
      }
    });
  }
  override async clearQueue(threadId: string) {
    return this.withHostLease(threadId, async (host) => {
      // Serialize recovery ownership without waiting for the execution/input queue.
      while (host.takingBack) await host.takingBack.catch(() => {});
      const task = this.takeBackQueue(threadId, host);
      host.takingBack = task;
      try {
        return await task;
      } finally {
        if (host.takingBack === task) host.takingBack = undefined;
      }
    });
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
      retirement = this.enqueueReload(host, async () => {
        await takingBack;
        if (host.native === native)
          await this.replaceNative(threadId, host, true, pending);
      });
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
    return this.withHostLease(threadId, async (host) => {
      // Let a starting send release its slot first; Stop must still be able to
      // retire that native host if its input or authentication hook stalls.
      while (host.reloading || (host.pendingSend && host.queueAction)) {
        if (host.reloading) await host.reloading;
        else await host.queueAction?.catch(() => {});
      }
      const apply = async () => {
        if (valid && !valid()) return;
        await host.native.getThread(threadId);
        if (valid && !valid()) return;
        await host.native.setModel(threadId, input);
      };
      // Native model changes can await auth and then mutate the session. Unlike a
      // read-only scan, an already-started change must finish before fresh input.
      await this.enqueueReload(host, apply);
    });
  }
  private async applyThinkingLevel(
    host: ThreadHost,
    threadId: string,
    level: ThinkingLevel,
  ) {
    const native = host.native;
    if (level !== "max") return native.setThinkingLevel(threadId, level);
    await native.sendMessage(threadId, {
      content: "/" + this.controlCommand + " thinking max",
    });
    const snapshot = await native.getThread(threadId);
    if (snapshot.lastError) throw new Error(snapshot.lastError);
  }
  override async setThinkingLevel(threadId: string, level: ThinkingLevel) {
    return this.withHostLease(threadId, async (host) => {
      while (host.reloading) await host.reloading;
      return this.applyThinkingLevel(host, threadId, level);
    });
  }
  override async renameThread(threadId: string, title: string) {
    return this.withHostLease(threadId, async (host) => {
      await host.native.renameThread(threadId, title);
      this.onCatalogChanged?.();
    });
  }
  override async archiveThread(threadId: string) {
    const archived = this.archivedThreads.has(threadId);
    this.archivedThreads.add(threadId);
    try {
      await this.cancelRun(threadId);
      await this.withHostLease(threadId, async (host) => {
        await host.native.archiveThread(threadId);
        this.onCatalogChanged?.();
      });
    } catch (error) {
      if (!archived) this.archivedThreads.delete(threadId);
      throw error;
    }
  }
  override async unarchiveThread(threadId: string) {
    const archived = this.archivedThreads.delete(threadId);
    try {
      await this.withHostLease(threadId, async (host) => {
        await host.native.unarchiveThread(threadId);
        this.onCatalogChanged?.();
      });
    } catch (error) {
      if (archived) this.archivedThreads.add(threadId);
      throw error;
    }
  }
  override async deleteThread(threadId: string) {
    await this.cancelRun(threadId);
    await this.withHostLease(threadId, async (host) => {
      if (host.reloading) await host.reloading.catch(() => {});
      this.invalidateQueue(host);
      this.checkpointAndDetach(threadId);
      await host.native.deleteThread(threadId);
      host.stopObserving?.();
      this.finishSettlement(host);
      host.state = "disposed";
      await host.dispose();
      host.retire();
      for (const subscription of host.subscriptions) subscription.unsubscribe();
      if (this.hosts.get(threadId) === host) this.hosts.delete(threadId);
      this.retired.delete(threadId);
      this.archivedThreads.delete(threadId);
      this.sources.clear(threadId);
      this.onCatalogChanged?.();
    });
  }
  override async respondToHostUiRequest(
    threadId: string,
    response: Parameters<PiThreadSupervisor["respondToHostUiRequest"]>[1],
  ) {
    return this.withHostLease(threadId, async (host) => {
      await host.native.respondToHostUiRequest(threadId, response);
    });
  }
  override async dispose() {
    this.disposed = true;
    if (this.sweepTimer) {
      clearTimeout(this.sweepTimer);
      this.sweepTimer = undefined;
    }
    this.eviction = { ...this.eviction, hostIdleTtlMs: Infinity };
    for (const [id, host] of this.hosts) {
      const pending = host.pendingSend;
      this.invalidateQueue(host);
      pending?.controller.abort();
      host.manualCompaction?.abort();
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
    this.retired.clear();
    await super.dispose();
  }
}
