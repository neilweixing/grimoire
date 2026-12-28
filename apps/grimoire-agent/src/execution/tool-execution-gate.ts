type LockMode = "read" | "write";

type Waiter = {
  mode: LockMode;
  cancelled: boolean;
  grant: () => void;
};

type ThreadLockState = {
  readers: number;
  writing: boolean;
  queue: Waiter[];
};

type SemaphoreWaiter = {
  cancelled: boolean;
  grant: () => void;
};

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new Error("Operation aborted");
}

const DEFAULT_MAX_CONCURRENT_SEARCHES = 4;

/**
 * Per-thread fair FIFO async read-write lock modeled on Codex's ToolCallRuntime.
 *
 * - Read calls (`read`, `ls`, `grep`, `find`, `inspect_dataset`) run concurrently.
 * - Write calls (`write`, `edit`, `bash`, `powershell`, `browser_*`, `todo`) hold
 *   exclusive access across permission checks, approval prompts, and execution.
 * - Queued waiters respect FIFO ordering (so reads behind a waiting write wait for
 *   it to complete) and detach immediately on abort so stalled callers never block
 *   later work.
 * - Search calls (`grep`, `find`) additionally pass through a bounded semaphore
 *   to avoid spawning unbounded ripgrep processes or saturating disk I/O.
 */
export class ToolExecutionGate {
  private readonly states = new Map<string, ThreadLockState>();
  private activeSearches = 0;
  private readonly searchQueue: SemaphoreWaiter[] = [];
  private readonly maxConcurrentSearches: number;

  constructor(maxConcurrentSearches = DEFAULT_MAX_CONCURRENT_SEARCHES) {
    this.maxConcurrentSearches = Math.max(1, Math.floor(maxConcurrentSearches));
  }

  /** Number of threads currently holding or waiting on a lock (for diagnostics/tests). */
  get trackedThreadCount(): number {
    return this.states.size;
  }

  async run<T>(
    threadId: string,
    mode: LockMode,
    signal: AbortSignal | undefined,
    fn: () => Promise<T>,
    options?: { search?: boolean },
  ): Promise<T> {
    const releaseLock = await this.acquire(threadId, mode, signal);
    try {
      if (signal?.aborted) throw abortError(signal);
      if (options?.search) {
        const releaseSearch = await this.acquireSearchSlot(signal);
        try {
          if (signal?.aborted) throw abortError(signal);
          return await fn();
        } finally {
          releaseSearch();
        }
      }
      return await fn();
    } finally {
      releaseLock();
    }
  }

  private stateFor(threadId: string): ThreadLockState {
    let state = this.states.get(threadId);
    if (!state) {
      state = { readers: 0, writing: false, queue: [] };
      this.states.set(threadId, state);
    }
    return state;
  }

  private makeRelease(
    threadId: string,
    state: ThreadLockState,
    mode: LockMode,
  ): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (mode === "read") state.readers = Math.max(0, state.readers - 1);
      else state.writing = false;
      this.drain(threadId, state);
    };
  }

  private acquire(
    threadId: string,
    mode: LockMode,
    signal?: AbortSignal,
  ): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    const state = this.stateFor(threadId);
    const canEnterImmediately =
      state.queue.length === 0 &&
      !state.writing &&
      (mode === "read" || state.readers === 0);
    if (canEnterImmediately) {
      if (mode === "read") state.readers++;
      else state.writing = true;
      return Promise.resolve(this.makeRelease(threadId, state, mode));
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        mode,
        cancelled: false,
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve(this.makeRelease(threadId, state, mode));
        },
      };
      const onAbort = () => {
        if (waiter.cancelled) return;
        waiter.cancelled = true;
        const index = state.queue.indexOf(waiter);
        if (index !== -1) state.queue.splice(index, 1);
        this.drain(threadId, state);
        reject(abortError(signal!));
      };
      state.queue.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private drain(threadId: string, state: ThreadLockState): void {
    while (state.queue.length > 0) {
      while (state.queue.length > 0 && state.queue[0]!.cancelled)
        state.queue.shift();
      if (state.queue.length === 0 || state.writing) break;
      const head = state.queue[0]!;
      if (head.mode === "write") {
        if (state.readers > 0) break;
        state.queue.shift();
        state.writing = true;
        head.grant();
        break;
      }
      while (
        state.queue.length > 0 &&
        (state.queue[0]!.cancelled || state.queue[0]!.mode === "read")
      ) {
        const next = state.queue.shift()!;
        if (next.cancelled) continue;
        state.readers++;
        next.grant();
      }
      break;
    }
    if (state.readers === 0 && !state.writing && state.queue.length === 0)
      this.states.delete(threadId);
  }

  private makeSearchRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeSearches = Math.max(0, this.activeSearches - 1);
      this.drainSearch();
    };
  }

  private acquireSearchSlot(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (
      this.searchQueue.length === 0 &&
      this.activeSearches < this.maxConcurrentSearches
    ) {
      this.activeSearches++;
      return Promise.resolve(this.makeSearchRelease());
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: SemaphoreWaiter = {
        cancelled: false,
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve(this.makeSearchRelease());
        },
      };
      const onAbort = () => {
        if (waiter.cancelled) return;
        waiter.cancelled = true;
        const index = this.searchQueue.indexOf(waiter);
        if (index !== -1) this.searchQueue.splice(index, 1);
        this.drainSearch();
        reject(abortError(signal!));
      };
      this.searchQueue.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private drainSearch(): void {
    while (
      this.activeSearches < this.maxConcurrentSearches &&
      this.searchQueue.length > 0
    ) {
      const next = this.searchQueue.shift()!;
      if (next.cancelled) continue;
      this.activeSearches++;
      next.grant();
    }
  }
}
