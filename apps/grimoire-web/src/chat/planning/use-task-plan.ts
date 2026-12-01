import { useCallback, useEffect, useState } from "react";
import { planResponseSchema, type TaskPlan } from "@grimoire/core";
import { workspaceApi } from "../../workspaces/api";

/** Read authoritative chat state; a stale request can never populate another chat. */
export function useTaskPlan(
  workspaceId: string,
  threadId: string,
  running: boolean,
  modelKey?: string,
) {
  const key = `${workspaceId}:${threadId}`;
  const [value, setValue] = useState<{ key: string; plan: TaskPlan | null }>();
  const [error, setError] = useState<{ key: string; message: string }>();
  const [revision, refresh] = useState(0);
  const reload = useCallback(() => refresh((value) => value + 1), []);
  const active = value?.key === key && value.plan?.status === "active";
  useEffect(() => {
    if (!threadId || threadId.startsWith("__")) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const response = planResponseSchema.parse(
          await workspaceApi(workspaceId, `/pi/threads/${threadId}/plan`, {
            signal: controller.signal,
          }),
        );
        if (!controller.signal.aborted) {
          setValue({ key, plan: response.plan });
          setError(undefined);
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setError({
            key,
            message: error instanceof Error ? error.message : String(error),
          });
      } finally {
        if (!controller.signal.aborted && (running || active))
          timer = setTimeout(() => void read(), 1000);
      }
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [workspaceId, threadId, key, running, active, revision, modelKey]);
  return {
    plan: value?.key === key ? value.plan : null,
    error: error?.key === key ? error.message : undefined,
    reload,
  };
}
