import type { SessionEntry } from "@earendil-works/pi-coding-agent";

/** Match Pi CLI's cumulative usage and latest assistant cache indicator. */
export function summarizeSessionUsage(entries: readonly SessionEntry[]) {
  let totalTokens = 0;
  let hasCacheActivity = false;
  let latestCacheHitRate: number | null = null;
  for (const entry of entries) {
    const message = entry.type === "message" ? entry.message : undefined;
    const usage =
      entry.type === "usage" ||
      entry.type === "compaction" ||
      entry.type === "branch_summary"
        ? entry.usage
        : message?.role === "assistant" || message?.role === "toolResult"
          ? message.usage
          : undefined;
    if (!usage) continue;
    const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
    totalTokens += prompt + usage.output;
    hasCacheActivity ||= usage.cacheRead > 0 || usage.cacheWrite > 0;
    if (message?.role === "assistant")
      latestCacheHitRate = prompt > 0 ? usage.cacheRead / prompt : null;
  }
  return {
    totalTokens: totalTokens > 0 ? totalTokens : null,
    latestCacheHitRate: hasCacheActivity ? latestCacheHitRate : null,
  };
}
