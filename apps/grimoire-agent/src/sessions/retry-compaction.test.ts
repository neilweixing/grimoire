import { expect, it, vi } from "vitest";
import {
  DEFAULT_COMPACTION_SETTINGS,
  SessionManager,
  type ExtensionAPI,
  type SessionBeforeCompactEvent,
} from "@earendil-works/pi-coding-agent";
import { assistantMessage, demoModel } from "../demo/demo.js";
import { guardRetryCompaction } from "./retry-compaction.js";

function fixture(
  usage = 30000,
  partial = false,
  field: "input" | "output" | "cacheRead" | "cacheWrite" = "input",
  output = 0,
) {
  const manager = SessionManager.inMemory();
  const measured = assistantMessage(demoModel);
  measured.usage.totalTokens = measured.usage[field] = usage;
  measured.usage.output += output;
  manager.appendMessage(measured);
  const failure = assistantMessage(demoModel);
  failure.stopReason = "error";
  if (partial) failure.content.push({ type: "text", text: "Partial response" });
  manager.appendContextEdit(manager.appendMessage(failure), null);
  const on = vi.fn();
  guardRetryCompaction({ on } as unknown as ExtensionAPI);
  const run = (reason: SessionBeforeCompactEvent["reason"] = "threshold") =>
    on.mock.calls[0]![1](
      {
        reason,
        willRetry: reason === "overflow",
        signal: new AbortController().signal,
        preparation: {
          settings: DEFAULT_COMPACTION_SETTINGS,
          tokensBefore: 200000,
        },
        branchEntries: manager.getBranch(),
      },
      { model: demoModel },
    );
  return { run, manager };
}

it("preserves manual and overflow recovery even after retry omissions", () => {
  const { run } = fixture();
  expect(run()).toEqual({ cancel: true });
  expect(run("manual")).toBeUndefined();
  expect(run("overflow")).toBeUndefined();
});

it("counts new messages against the real threshold", () => {
  const { run, manager } = fixture(111600);
  expect(run()).toEqual({ cancel: true });
  manager.appendMessage({
    role: "user",
    content: "x".repeat(1000),
    timestamp: Date.now(),
  });
  expect(run()).toBeUndefined();
});

it("defers to Pi for missing usage, partial responses or a changed model", () => {
  expect(fixture(0).run()).toBeUndefined();
  expect(fixture(30000, true).run()).toBeUndefined();
  const { run, manager } = fixture();
  manager.appendModelChange("other", "other");
  expect(run()).toBeUndefined();
});

it("does not cancel compaction based on output tokens alone", () => {
  expect(fixture(60, false, "output").run()).toBeUndefined();
});

it.each(["cacheRead", "cacheWrite"] as const)(
  "accepts input reported entirely as %s",
  (field) => {
    expect(fixture(30000, false, field).run()).toEqual({ cancel: true });
    expect(fixture(120000, false, field).run()).toBeUndefined();
  },
);

it("defers to Pi when totalTokens omits completion tokens", () => {
  expect(fixture(110000, false, "input", 4000).run()).toBeUndefined();
  expect(fixture(30000, false, "cacheRead", 100).run()).toBeUndefined();
});
