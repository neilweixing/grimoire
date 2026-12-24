import { useEffect, useState } from "react";
import { ApiError } from "../shared/api/api";
import { workspaceApi } from "../workspaces/api";

type Status = {
  key: string;
  request: symbol;
  state: "pending" | "stopping" | "done" | "stopped" | "error";
  message?: string;
  stopFailed?: boolean;
  external?: boolean;
};

export function useManualCompaction(
  workspaceId: string,
  threadId: string,
  active: boolean,
) {
  const key = `${workspaceId}:${threadId}`;
  const path = `/pi/threads/${threadId}/compact`;
  const [result, setResult] = useState<Status>();
  const status = result?.key === key ? result : undefined;
  const compacting =
    active || status?.state === "pending" || status?.state === "stopping";
  useEffect(() => {
    if (status?.external && !active) {
      setResult((value) => (value === status ? undefined : value));
      return;
    }
    if (status?.state !== "done" && status?.state !== "stopped") return;
    const timer = setTimeout(
      () => setResult((value) => (value === status ? undefined : value)),
      3000,
    );
    return () => clearTimeout(timer);
  }, [status, active]);

  const start = () => {
    if (compacting) return;
    const request = Symbol();
    setResult({ key, request, state: "pending" });
    const finish = (state: "done" | "stopped" | "error", message?: string) =>
      setResult((previous) =>
        previous?.request === request
          ? { key, request, state, message }
          : previous,
      );
    void workspaceApi(workspaceId, path, { method: "POST" }).then(
      () => finish("done"),
      (error: unknown) => {
        if (error instanceof ApiError && error.code === "aborted")
          finish("stopped");
        else
          finish("error", error instanceof Error ? error.message : undefined);
      },
    );
  };

  const stop = () => {
    if (!compacting || status?.state === "stopping") return;
    // Acknowledging Stop does not undo a summary Pi has already saved.
    // Only the original request can report its final outcome; external runs
    // clear once the server reports compaction is no longer active.
    const external = status?.state !== "pending";
    const stopping: Status = {
      key,
      request: status?.request ?? Symbol(),
      state: "stopping",
      ...(external ? { external: true } : {}),
    };
    setResult(stopping);
    void workspaceApi(workspaceId, `${path}/cancel`, { method: "POST" }).then(
      () => {},
      () =>
        setResult((previous) =>
          previous === stopping
            ? {
                ...stopping,
                state: external ? "error" : "pending",
                stopFailed: true,
              }
            : previous,
        ),
    );
  };
  return { status, compacting, start, stop };
}
