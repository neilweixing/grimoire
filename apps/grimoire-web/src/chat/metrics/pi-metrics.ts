import { useEffect, useRef, useState } from "react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import {
  threadMetricsResponseSchema,
  type ThreadMetricsResponse,
} from "@grimoire/core";
import { useWorkspace } from "../../workspaces/context";
import { workspaceApi } from "../../workspaces/api";

const REFRESH_DELAY_MS = 75;
const RETRY_DELAYS_MS = [500, 1500];

export type PiMetrics = {
  totalTokens: number | null;
  latestCacheHitRate: number | null;
  contextUsedPercent: number | null;
};

export function usePiMetrics(): PiMetrics {
  const { metadata, status, state } = usePiRuntimeExtras();
  const { id: workspaceId } = useWorkspace();
  const { id, config } = metadata;
  const providerId = config?.provider;
  const modelId = config?.modelId;
  const key = `${workspaceId}:${id}`;
  const [saved, setSaved] = useState<{
    key: string;
    value: ThreadMetricsResponse;
  }>();
  // Start-to-finish streaming updates replace one message in place; only its
  // completion changes the settled length. Tool results and compaction count too.
  const settledLength =
    state.messages.length - (state.streamingMessageIndex === undefined ? 0 : 1);
  const compacting = state.compaction.active;
  const requestRefresh = useRef<() => void>(null);

  useEffect(() => {
    if (!id || id.startsWith("__")) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let queued = false;
    const refresh = async (attempt = 0) => {
      inFlight = true;
      let retryDelay: number | undefined;
      try {
        const raw = await workspaceApi(
          workspaceId,
          `/pi/threads/${id}/metrics`,
          {
            signal: controller.signal,
          },
        );
        if (!controller.signal.aborted)
          setSaved({ key, value: threadMetricsResponseSchema.parse(raw) });
      } catch {
        retryDelay = RETRY_DELAYS_MS[attempt];
      } finally {
        inFlight = false;
        if (!controller.signal.aborted && queued) {
          queued = false;
          schedule();
        } else if (!controller.signal.aborted && retryDelay !== undefined) {
          timer = setTimeout(() => void refresh(attempt + 1), retryDelay);
        }
      }
    };
    const schedule = () => {
      // Only a session switch cancels an active request. Changes during it
      // coalesce into one follow-up instead of discarding a useful response.
      if (inFlight) {
        queued = true;
      } else {
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), REFRESH_DELAY_MS);
      }
    };
    requestRefresh.current = schedule;
    window.addEventListener("online", schedule);
    window.addEventListener("focus", schedule);
    return () => {
      requestRefresh.current = null;
      window.removeEventListener("online", schedule);
      window.removeEventListener("focus", schedule);
      controller.abort();
      clearTimeout(timer);
    };
  }, [workspaceId, id, key]);

  useEffect(() => {
    requestRefresh.current?.();
  }, [key, status, settledLength, compacting, providerId, modelId]);

  const value = saved?.key === key ? saved.value : undefined;
  const selected = value?.model;
  const sameModel =
    selected?.providerId === providerId && selected?.modelId === modelId;
  return {
    totalTokens: value?.totalTokens ?? null,
    latestCacheHitRate: value?.latestCacheHitRate ?? null,
    contextUsedPercent: sameModel ? (value?.contextUsedPercent ?? null) : null,
  };
}
