import { useCallback, useEffect, useRef, useState } from "react";
import {
  workspaceGitDiffSchema,
  workspaceGitStatusSchema,
  type WorkspaceGitDiff,
  type WorkspaceGitDiffScope,
  type WorkspaceGitStatus,
} from "@grimoire/core";
import { api } from "../shared/api/api";

export function useWorkspaceGitStatus(
  workspaceId: string,
  options: { active: boolean; refreshSignal: number; foldersKey?: string },
) {
  const [state, setState] = useState<{
    workspaceId: string;
    status: WorkspaceGitStatus | null;
    loading: boolean;
    error: boolean;
    revision: number;
  }>({
    workspaceId,
    status: null,
    loading: false,
    error: false,
    revision: 0,
  });
  const activeController = useRef<AbortController | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    const seq = ++requestSeq.current;
    setState((prev) => ({
      workspaceId,
      status: prev.workspaceId === workspaceId ? prev.status : null,
      loading: true,
      error: false,
      revision: prev.revision,
    }));
    try {
      const parsed = workspaceGitStatusSchema.parse(
        await api(
          `/pi/workspaces/${encodeURIComponent(workspaceId)}/git/status`,
          {
            signal: controller.signal,
          },
        ),
      );
      if (controller.signal.aborted || requestSeq.current !== seq) return;
      setState((prev) => ({
        workspaceId,
        status: parsed,
        loading: false,
        error: false,
        revision: prev.revision + 1,
      }));
    } catch {
      if (controller.signal.aborted || requestSeq.current !== seq) return;
      setState((prev) => ({
        workspaceId,
        status: prev.workspaceId === workspaceId ? prev.status : null,
        loading: false,
        error: true,
        revision: prev.revision,
      }));
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      activeController.current?.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  useEffect(() => {
    if (options.active) void load();
  }, [options.active, load]);

  useEffect(() => {
    if (options.refreshSignal > 0) void load();
  }, [options.refreshSignal, load]);

  const prevFoldersKey = useRef(options.foldersKey);
  useEffect(() => {
    if (prevFoldersKey.current === options.foldersKey) return;
    prevFoldersKey.current = options.foldersKey;
    void load();
  }, [options.foldersKey, load]);

  return {
    status: state.workspaceId === workspaceId ? state.status : null,
    loading: state.workspaceId === workspaceId ? state.loading : true,
    error: state.workspaceId === workspaceId ? state.error : false,
    revision: state.workspaceId === workspaceId ? state.revision : 0,
    refresh: load,
  };
}

export function useWorkspaceGitDiff(
  workspaceId: string,
  filePath: string | null,
  scope: WorkspaceGitDiffScope,
  revision: number,
  folder?: string | null,
) {
  const [state, setState] = useState<{
    key: string;
    diff: WorkspaceGitDiff | null;
    loading: boolean;
    error: boolean;
  }>({
    key: "",
    diff: null,
    loading: false,
    error: false,
  });
  const key = filePath
    ? `${workspaceId}:${folder ?? ""}:${filePath}:${scope}`
    : "";

  useEffect(() => {
    if (!filePath) return;
    const controller = new AbortController();
    setState((prev) => ({
      key,
      diff: prev.key === key ? prev.diff : null,
      loading: true,
      error: false,
    }));
    const query = new URLSearchParams({ path: filePath, scope });
    if (folder) query.set("folder", folder);
    void api(
      `/pi/workspaces/${encodeURIComponent(workspaceId)}/git/diff?${query.toString()}`,
      { signal: controller.signal },
    )
      .then((raw) => {
        if (controller.signal.aborted) return;
        const parsed = workspaceGitDiffSchema.parse(raw);
        setState({ key, diff: parsed, loading: false, error: false });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState({ key, diff: null, loading: false, error: true });
      });
    return () => controller.abort();
  }, [workspaceId, folder, filePath, scope, revision, key]);

  if (!filePath) return { diff: null, loading: false, error: false };
  return {
    diff: state.key === key ? state.diff : null,
    loading: state.key === key ? state.loading : true,
    error: state.key === key ? state.error : false,
  };
}
