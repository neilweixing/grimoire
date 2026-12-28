import { describe, expect, it } from "vitest";
import type {
  ExtensionAPI,
  ToolDefinition,
} from "../apps/grimoire-agent/node_modules/@earendil-works/pi-coding-agent/dist/index.js";
import { ToolExecutionGate } from "../apps/grimoire-agent/src/execution/tool-execution-gate";
import { attachTodoExtension } from "../apps/grimoire-agent/src/todo/extension";
import { TodoStore } from "../apps/grimoire-agent/src/todo/store";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("ToolExecutionGate", () => {
  it("runs concurrent reads in parallel, serializes writes, and enforces FIFO fairness", async () => {
    const gate = new ToolExecutionGate();
    const order: string[] = [];
    const r1Ready = deferred();
    const r2Ready = deferred();
    const releaseReads = deferred();
    const w1Ready = deferred();
    const releaseWrite = deferred();

    const r1 = gate.run("t1", "read", undefined, async () => {
      order.push("r1:start");
      r1Ready.resolve();
      await releaseReads.promise;
      order.push("r1:end");
    });
    const r2 = gate.run("t1", "read", undefined, async () => {
      order.push("r2:start");
      r2Ready.resolve();
      await releaseReads.promise;
      order.push("r2:end");
    });
    await Promise.all([r1Ready.promise, r2Ready.promise]);
    expect(order).toEqual(["r1:start", "r2:start"]);

    const w1 = gate.run("t1", "write", undefined, async () => {
      order.push("w1:start");
      w1Ready.resolve();
      await releaseWrite.promise;
      order.push("w1:end");
    });
    const r3 = gate.run("t1", "read", undefined, async () => {
      order.push("r3:start");
      order.push("r3:end");
    });

    await Promise.resolve();
    // r3 arrived behind w1, so it must wait even though r1 and r2 hold read locks.
    expect(order).toEqual(["r1:start", "r2:start"]);

    releaseReads.resolve();
    await w1Ready.promise;
    expect(order).toContain("w1:start");
    expect(order).not.toContain("r3:start");

    releaseWrite.resolve();
    await Promise.all([r1, r2, w1, r3]);
    expect(order.indexOf("w1:start")).toBeGreaterThan(order.indexOf("r1:end"));
    expect(order.indexOf("w1:start")).toBeGreaterThan(order.indexOf("r2:end"));
    expect(order.indexOf("r3:start")).toBeGreaterThan(order.indexOf("w1:end"));
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("releases the write lock after an exception so queued calls still run", async () => {
    const gate = new ToolExecutionGate();
    const w1 = gate.run("t1", "write", undefined, async () => {
      throw new Error("boom");
    });
    const r1 = gate.run("t1", "read", undefined, async () => "ok");
    await expect(w1).rejects.toThrow("boom");
    await expect(r1).resolves.toBe("ok");
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("wakes queued readers immediately when an ahead-of-line writer aborts", async () => {
    const gate = new ToolExecutionGate();
    const holderReady = deferred();
    const releaseHolder = deferred();
    const writerAbort = new AbortController();

    const holder = gate.run("t1", "read", undefined, async () => {
      holderReady.resolve();
      await releaseHolder.promise;
      return "holder";
    });
    await holderReady.promise;

    const abortedWriter = gate.run(
      "t1",
      "write",
      writerAbort.signal,
      async () => "should-not-run",
    );
    const trailingReader = gate.run("t1", "read", undefined, async () => "ran");

    // Aborting the queued writer must immediately unblock the trailing reader
    // even before the original read holder releases.
    writerAbort.abort(new Error("cancelled"));
    await expect(abortedWriter).rejects.toThrow("cancelled");
    await expect(trailingReader).resolves.toBe("ran");

    releaseHolder.resolve();
    await expect(holder).resolves.toBe("holder");
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("rejects already-aborted calls without tracking thread state", async () => {
    const gate = new ToolExecutionGate();
    const controller = new AbortController();
    controller.abort(new Error("pre-aborted"));
    await expect(
      gate.run("t1", "read", controller.signal, async () => "nope"),
    ).rejects.toThrow("pre-aborted");
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("isolates locks across independent threads", async () => {
    const gate = new ToolExecutionGate();
    const writeStarted = deferred();
    const releaseWrite = deferred();

    const writeA = gate.run("thread-a", "write", undefined, async () => {
      writeStarted.resolve();
      await releaseWrite.promise;
      return "a";
    });
    await writeStarted.promise;

    await expect(
      gate.run("thread-b", "write", undefined, async () => "b"),
    ).resolves.toBe("b");

    releaseWrite.resolve();
    await expect(writeA).resolves.toBe("a");
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("bounds concurrent search calls and unblocks queued searches on abort", async () => {
    const gate = new ToolExecutionGate(2);
    let active = 0;
    let peak = 0;
    const aborted = new AbortController();
    const started = Array.from({ length: 5 }, () => deferred());
    const gates = Array.from({ length: 5 }, () => deferred());

    const runSearch = (index: number, signal?: AbortSignal) =>
      gate.run(
        "t1",
        "read",
        signal,
        async () => {
          active++;
          peak = Math.max(peak, active);
          started[index]!.resolve();
          await gates[index]!.promise;
          active--;
          return index;
        },
        { search: true },
      );

    const p0 = runSearch(0);
    const p1 = runSearch(1);
    const p2 = runSearch(2, aborted.signal);
    const p3 = runSearch(3);

    await Promise.all([started[0]!.promise, started[1]!.promise]);
    expect(active).toBe(2);

    aborted.abort(new Error("search-cancelled"));
    await expect(p2).rejects.toThrow("search-cancelled");

    gates[0]!.resolve();
    gates[1]!.resolve();
    gates[3]!.resolve();
    await expect(Promise.all([p0, p1, p3])).resolves.toEqual([0, 1, 3]);
    expect(peak).toBe(2);
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("coordinates the todo extension with parallel reads through a shared gate", async () => {
    const gate = new ToolExecutionGate();
    const events: string[] = [];
    let registered!: ToolDefinition<any, any, any>;
    const pi = {
      registerTool(tool: ToolDefinition<any, any, any>) {
        registered = tool;
      },
      on() {},
      appendEntry() {
        events.push("todo:entry");
      },
    } as unknown as ExtensionAPI;

    attachTodoExtension(pi, new TodoStore(), () => true, gate);
    expect(registered.executionMode).toBe("parallel");

    const ctx = {
      sessionManager: { getSessionId: () => "t-todo" },
    } as never;
    const bothReadsEntered = deferred();
    let reads = 0;

    const todoCall = registered.execute(
      "todo-1",
      { action: "create", subject: "Check files" },
      undefined,
      undefined,
      ctx,
    );
    const readA = gate.run("t-todo", "read", undefined, async () => {
      events.push("rA:start");
      if (++reads === 2) bothReadsEntered.resolve();
      await bothReadsEntered.promise;
      events.push("rA:end");
    });
    const readB = gate.run("t-todo", "read", undefined, async () => {
      events.push("rB:start");
      if (++reads === 2) bothReadsEntered.resolve();
      await bothReadsEntered.promise;
      events.push("rB:end");
    });

    await Promise.all([todoCall, readA, readB]);
    expect(events[0]).toBe("todo:entry");
    expect(reads).toBe(2);
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("wakes multiple trailing readers concurrently when a queued writer aborts", async () => {
    const gate = new ToolExecutionGate();
    const holderReady = deferred();
    const releaseHolder = deferred();
    const writerAbort = new AbortController();
    const bothReadersEntered = deferred();
    let activeTrailing = 0;

    const holder = gate.run("t1", "read", undefined, async () => {
      holderReady.resolve();
      await releaseHolder.promise;
    });
    await holderReady.promise;

    const writer = gate.run("t1", "write", writerAbort.signal, async () => {
      throw new Error("should-not-run");
    });
    const r2 = gate.run("t1", "read", undefined, async () => {
      if (++activeTrailing === 2) bothReadersEntered.resolve();
      await bothReadersEntered.promise;
      return "r2";
    });
    const r3 = gate.run("t1", "read", undefined, async () => {
      if (++activeTrailing === 2) bothReadersEntered.resolve();
      await bothReadersEntered.promise;
      return "r3";
    });

    writerAbort.abort(new Error("writer-aborted"));
    await expect(writer).rejects.toThrow("writer-aborted");
    await expect(Promise.all([r2, r3])).resolves.toEqual(["r2", "r3"]);
    releaseHolder.resolve();
    await holder;
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("handles queued reader abort and middle-writer abort without breaking FIFO grouping", async () => {
    const gate = new ToolExecutionGate();
    const w1Ready = deferred();
    const releaseW1 = deferred();
    const rAbortedController = new AbortController();
    const wAbortedController = new AbortController();
    const trailingBothEntered = deferred();
    let trailingCount = 0;

    const w1 = gate.run("t1", "write", undefined, async () => {
      w1Ready.resolve();
      await releaseW1.promise;
      return "w1";
    });
    await w1Ready.promise;

    const rAborted = gate.run(
      "t1",
      "read",
      rAbortedController.signal,
      async () => "nope",
    );
    const r2 = gate.run("t1", "read", undefined, async () => {
      if (++trailingCount === 2) trailingBothEntered.resolve();
      await trailingBothEntered.promise;
      return "r2";
    });
    const wAborted = gate.run(
      "t1",
      "write",
      wAbortedController.signal,
      async () => "nope",
    );
    const r3 = gate.run("t1", "read", undefined, async () => {
      if (++trailingCount === 2) trailingBothEntered.resolve();
      await trailingBothEntered.promise;
      return "r3";
    });

    rAbortedController.abort(new Error("r-aborted"));
    wAbortedController.abort(new Error("w-aborted"));
    await expect(rAborted).rejects.toThrow("r-aborted");
    await expect(wAborted).rejects.toThrow("w-aborted");

    releaseW1.resolve();
    await expect(Promise.all([w1, r2, r3])).resolves.toEqual([
      "w1",
      "r2",
      "r3",
    ]);
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("releases both search slot and read lock when a queued search aborts, letting trailing writes proceed", async () => {
    const gate = new ToolExecutionGate(1);
    const s1Ready = deferred();
    const releaseS1 = deferred();
    const s2Abort = new AbortController();

    const s1 = gate.run(
      "t-other",
      "read",
      undefined,
      async () => {
        s1Ready.resolve();
        await releaseS1.promise;
        return "s1";
      },
      { search: true },
    );
    await s1Ready.promise;

    // On t-main, s2 holds the read lock while waiting for the global search slot.
    const s2 = gate.run(
      "t-main",
      "read",
      s2Abort.signal,
      async () => "should-not-run",
      { search: true },
    );
    const trailingWrite = gate.run(
      "t-main",
      "write",
      undefined,
      async () => "wrote",
    );
    // A non-search read on a different thread must not be blocked by saturated searches.
    await expect(
      gate.run("t-free", "read", undefined, async () => "instant"),
    ).resolves.toBe("instant");

    s2Abort.abort(new Error("search-wait-aborted"));
    await expect(s2).rejects.toThrow("search-wait-aborted");
    await expect(trailingWrite).resolves.toBe("wrote");

    releaseS1.resolve();
    await expect(s1).resolves.toBe("s1");
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("releases the lock when a callback throws synchronously", async () => {
    const gate = new ToolExecutionGate();
    const syncFail = gate.run("t1", "write", undefined, () => {
      throw new Error("sync-boom");
    });
    const next = gate.run("t1", "read", undefined, async () => "recovered");
    await expect(syncFail).rejects.toThrow("sync-boom");
    await expect(next).resolves.toBe("recovered");
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("waits for out-of-order reader completions before starting a queued writer", async () => {
    const gate = new ToolExecutionGate();
    const r1Ready = deferred();
    const r2Ready = deferred();
    const releaseR1 = deferred();
    const releaseR2 = deferred();
    const order: string[] = [];

    const r1 = gate.run("t1", "read", undefined, async () => {
      order.push("r1:start");
      r1Ready.resolve();
      await releaseR1.promise;
      order.push("r1:end");
    });
    const r2 = gate.run("t1", "read", undefined, async () => {
      order.push("r2:start");
      r2Ready.resolve();
      await releaseR2.promise;
      order.push("r2:end");
    });
    await Promise.all([r1Ready.promise, r2Ready.promise]);

    const w1 = gate.run("t1", "write", undefined, async () => {
      order.push("w1:start");
    });

    // Finish r2 first; w1 must still wait for r1.
    releaseR2.resolve();
    await r2;
    await Promise.resolve();
    expect(order).not.toContain("w1:start");

    releaseR1.resolve();
    await Promise.all([r1, w1]);
    expect(order.indexOf("w1:start")).toBeGreaterThan(order.indexOf("r1:end"));
    expect(order.indexOf("w1:start")).toBeGreaterThan(order.indexOf("r2:end"));
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("never violates reader/writer exclusion under randomized concurrent stress", async () => {
    const gate = new ToolExecutionGate(3);
    let activeReaders = 0;
    let activeWriters = 0;
    let activeSearches = 0;
    let peakSearches = 0;
    let violations = 0;

    const tasks = Array.from({ length: 60 }, (_, i) => {
      const mode = i % 4 === 0 ? "write" : "read";
      const search = mode === "read" && i % 2 === 1;
      const controller = new AbortController();
      const shouldAbort = i % 9 === 0;
      const shouldThrow = !shouldAbort && i % 11 === 0;
      const timer = shouldAbort
        ? setTimeout(() => controller.abort(new Error(`abort-${i}`)), i % 5)
        : undefined;
      return gate
        .run(
          "stress",
          mode,
          controller.signal,
          async () => {
            if (mode === "read") {
              activeReaders++;
              if (activeWriters > 0) violations++;
              if (search) {
                activeSearches++;
                peakSearches = Math.max(peakSearches, activeSearches);
                if (activeSearches > 3) violations++;
              }
            } else {
              activeWriters++;
              if (activeWriters > 1 || activeReaders > 0) violations++;
            }
            try {
              await new Promise((resolve) => setTimeout(resolve, (i % 4) + 1));
              if (shouldThrow) throw new Error(`fail-${i}`);
            } finally {
              if (mode === "read") {
                if (search) activeSearches--;
                activeReaders--;
              } else {
                activeWriters--;
              }
            }
          },
          { search },
        )
        .catch(() => {})
        .finally(() => {
          if (timer) clearTimeout(timer);
        });
    });

    await Promise.all(tasks);
    expect(violations).toBe(0);
    expect(peakSearches).toBeLessThanOrEqual(3);
    expect(activeReaders).toBe(0);
    expect(activeWriters).toBe(0);
    expect(activeSearches).toBe(0);
    expect(gate.trackedThreadCount).toBe(0);
  });

  it("aborts a queued todo call if the session becomes inactive while waiting", async () => {
    const gate = new ToolExecutionGate();
    let current = true;
    const appended: unknown[] = [];
    const store = new TodoStore();
    let registered!: ToolDefinition<any, any, any>;
    const pi = {
      registerTool(tool: ToolDefinition<any, any, any>) {
        registered = tool;
      },
      on() {},
      appendEntry(_type: string, details: unknown) {
        appended.push(details);
      },
    } as unknown as ExtensionAPI;

    attachTodoExtension(pi, store, () => current, gate);
    const holderReady = deferred();
    const releaseHolder = deferred();
    const holder = gate.run("t-stale", "write", undefined, async () => {
      holderReady.resolve();
      await releaseHolder.promise;
    });
    await holderReady.promise;

    const queuedTodo = registered.execute(
      "todo-stale",
      { action: "create", subject: "Should not commit" },
      undefined,
      undefined,
      { sessionManager: { getSessionId: () => "t-stale" } } as never,
    );
    current = false;
    releaseHolder.resolve();
    await holder;
    await expect(queuedTodo).rejects.toThrow("no longer active");
    expect(store.get("t-stale").tasks).toHaveLength(0);
    expect(appended).toHaveLength(0);
    expect(gate.trackedThreadCount).toBe(0);
  });
});
