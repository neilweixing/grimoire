import { useEffect, useState } from "react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import {
  summarizeConversation,
  threadMetricsResponseSchema,
  type ChatMessage,
  type ThreadMetricsResponse,
} from "@grimoire/core";
import { useWorkspace } from "../../workspaces/context";
import { workspaceApi } from "../../workspaces/api";

export function usePiMetrics() {
  const { metadata, status, state } = usePiRuntimeExtras();
  const workspace = useWorkspace();
  const key = `${workspace.id}:${metadata.id}`;
  const providerId = metadata.config?.provider;
  const modelId = metadata.config?.modelId;
  const [saved, setSaved] = useState<{
    key: string;
    value: ThreadMetricsResponse;
    failed: boolean;
  }>();
  useEffect(() => {
    if (!metadata.id || metadata.id.startsWith("__")) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const value = threadMetricsResponseSchema.parse(
          await workspaceApi(
            workspace.id,
            `/pi/threads/${metadata.id}/metrics`,
            { signal: controller.signal },
          ),
        );
        if (!controller.signal.aborted) setSaved({ key, value, failed: false });
      } catch {
        if (!controller.signal.aborted)
          setSaved((previous) =>
            previous?.key === key ? { ...previous, failed: true } : previous,
          );
      } finally {
        // A slow request owns its polling slot; earlier responses cannot arrive
        // after a newer poll and replace its values.
        if (!controller.signal.aborted && status === "running")
          timer = setTimeout(() => void poll(), 1000);
      }
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [metadata.id, status, workspace.id, key, providerId, modelId]);
  const current = saved?.key === key ? saved : undefined;
  const runs = current?.value.runs ?? [];
  const nativeCalls = state.messages.filter(
    (message) => message.role === "assistant",
  ).length;
  const recordedCalls = runs.reduce(
    (sum, run) => sum + (run.completedCalls ?? run.modelCalls),
    0,
  );
  const messages: ChatMessage[] = state.messages
    .filter((message) => message.role === "user")
    .map((_, index) => ({
      id: `user-${index}`,
      role: "user",
      status: "complete",
      content: [],
    }));
  for (const [index, metrics] of runs.entries())
    messages.push({
      id: `run-${index}`,
      role: "assistant",
      status: "complete",
      content: [],
      metrics,
    });
  const result = summarizeConversation(messages, {
    historyComplete: !current?.failed && nativeCalls === recordedCalls,
  });
  const selected = current?.value.model;
  const last = runs.at(-1);
  const sameModel =
    !current?.failed &&
    selected?.providerId === providerId &&
    selected?.modelId === modelId;
  const contextWindow = sameModel ? (selected?.contextWindow ?? null) : null;
  const contextInputTokens =
    sameModel && last?.providerId === providerId && last?.model === modelId
      ? result.contextInputTokens
      : null;
  return {
    ...result,
    tokensPerSecond: current?.failed ? null : result.tokensPerSecond,
    contextWindow,
    contextInputTokens,
    contextUsedPercent:
      contextInputTokens !== null && contextWindow
        ? (contextInputTokens / contextWindow) * 100
        : null,
  };
}
