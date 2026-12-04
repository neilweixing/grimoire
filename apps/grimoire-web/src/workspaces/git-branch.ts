import { useEffect, useState } from "react";
import { workspaceGitSchema } from "@grimoire/core";
import { api } from "../shared/api/api";
import { useWorkspace } from "./context";

export function useWorkspaceGitBranch() {
  const { id } = useWorkspace();
  const [saved, setSaved] = useState<{ id: string; branch: string | null }>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    const refresh = async () => {
      if (pending || controller.signal.aborted) return;
      pending = true;
      clearTimeout(timer);
      try {
        const { branch } = workspaceGitSchema.parse(
          await api(`/pi/workspaces/${encodeURIComponent(id)}/git`, {
            signal: controller.signal,
          }),
        );
        if (!controller.signal.aborted) setSaved({ id, branch });
      } catch {
        if (!controller.signal.aborted) setSaved({ id, branch: null });
      } finally {
        pending = false;
        if (!controller.signal.aborted)
          timer = setTimeout(() => void refresh(), 5000);
      }
    };
    const onFocus = () => void refresh();
    void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [id]);
  return saved?.id === id ? saved.branch : null;
}
