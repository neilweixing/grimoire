import { z } from "zod";
import type { ChatMessage } from "./sessions.js";

const metricCount = z.number().nonnegative();
export const runMetricsSchema = z.object({
  model: z.string(),
  providerId: z.string(),
  modelCalls: metricCount.int(),
  completedCalls: metricCount.int().optional(),
  toolCalls: metricCount.int(),
  totalTokens: metricCount.nullable(),
  inputTokens: metricCount.nullable(),
  outputTokens: metricCount.nullable(),
  cacheReadTokens: metricCount.nullable(),
  cacheWriteTokens: metricCount.nullable(),
  usageComplete: z.boolean(),
  cacheComplete: z.boolean(),
  cacheUsage: z
    .object({
      calls: metricCount.int(),
      inputTokens: metricCount,
      readTokens: metricCount,
    })
    .optional(),
  modelDurationMs: metricCount.nullable(),
  durationMs: metricCount,
  contextWindow: metricCount.positive().nullable(),
  contextInputTokens: metricCount.nullable(),
});
export type RunMetrics = z.infer<typeof runMetricsSchema>;

export const threadMetricsResponseSchema = z.object({
  totalTokens: metricCount.nullable(),
  latestCacheHitRate: z.number().min(0).max(1).nullable(),
  contextUsedPercent: metricCount.nullable(),
  model: z
    .object({
      providerId: z.string().nullable(),
      modelId: z.string().nullable(),
      contextWindow: metricCount.positive().nullable(),
    })
    .optional(),
});
export type ThreadMetricsResponse = z.infer<typeof threadMetricsResponseSchema>;

export function summarizeConversation(
  messages: ChatMessage[],
  options: { historyComplete?: boolean } = {},
) {
  const assistants = messages.filter((message) => message.role === "assistant");
  const runs = assistants.flatMap((message) =>
    message.metrics ? [message.metrics] : [],
  );
  const last = runs.at(-1);
  const historyComplete =
    options.historyComplete ?? runs.length === assistants.length;
  const usageComplete =
    assistants.length > 0 &&
    historyComplete &&
    runs.every((run) => run.usageComplete);
  const knownRuns = runs.filter((run) => run.totalTokens !== null);
  // Old runs can only establish cache coverage when every call reported it.
  const cache = runs.map(
    (run) =>
      run.cacheUsage ??
      (run.usageComplete && run.cacheComplete
        ? {
            calls: run.modelCalls,
            inputTokens:
              (run.inputTokens ?? 0) +
              (run.cacheReadTokens ?? 0) +
              (run.cacheWriteTokens ?? 0),
            readTokens: run.cacheReadTokens ?? 0,
          }
        : { calls: 0, inputTokens: 0, readTokens: 0 }),
  );
  const cacheInput = cache.reduce((sum, value) => sum + value.inputTokens, 0);
  const cacheRead = cache.reduce((sum, value) => sum + value.readTokens, 0);
  return {
    rounds: messages.filter((message) => message.role === "user").length,
    steps: runs.reduce((sum, run) => sum + run.modelCalls + run.toolCalls, 0),
    stepsComplete: historyComplete,
    totalTokens: knownRuns.length
      ? knownRuns.reduce((sum, run) => sum + run.totalTokens!, 0)
      : null,
    usageComplete,
    cacheHitRate: cacheInput > 0 ? cacheRead / cacheInput : null,
    cacheComplete:
      historyComplete &&
      runs.length > 0 &&
      runs.every((run) => run.cacheComplete),
    tokensPerSecond:
      last?.usageComplete &&
      last.outputTokens !== null &&
      last.modelDurationMs &&
      last.modelDurationMs > 0
        ? last.outputTokens / (last.modelDurationMs / 1000)
        : null,
    contextInputTokens: last?.contextInputTokens ?? null,
    contextWindow: last?.contextWindow ?? null,
    contextUsedPercent:
      last?.contextInputTokens != null && last.contextWindow
        ? (last.contextInputTokens / last.contextWindow) * 100
        : null,
    model: last?.model ?? null,
  };
}
