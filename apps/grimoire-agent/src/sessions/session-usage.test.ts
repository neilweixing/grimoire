import { SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { assistantMessage, demoModel } from "../demo/demo";
import { summarizeSessionUsage } from "./session-usage";

it("uses only the latest assistant for cache hit and includes separately billed usage in totals", () => {
  const entries = SessionManager.inMemory("/");
  const first = assistantMessage(demoModel);
  const latest = assistantMessage(demoModel);
  Object.assign(first.usage, { input: 40, output: 20, cacheRead: 60 });
  Object.assign(latest.usage, { input: 80, output: 10, cacheWrite: 20 });
  expect(summarizeSessionUsage([])).toEqual({
    totalTokens: null,
    latestCacheHitRate: null,
  });
  entries.appendMessage(first);
  expect(summarizeSessionUsage(entries.getEntries()).latestCacheHitRate).toBe(
    0.6,
  );
  entries.appendMessage(latest);
  entries.appendUsage(
    "cache_warm",
    demoModel.provider,
    demoModel.id,
    first.usage,
  );
  expect(summarizeSessionUsage(entries.getEntries())).toEqual({
    totalTokens: 350,
    latestCacheHitRate: 0,
  });
});
