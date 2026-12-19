import { useEffect, useRef, useState, type RefObject } from "react";
import type { AssistantRuntime } from "@assistant-ui/react";
import type { PiRuntimeExtras } from "@assistant-ui/react-pi";
import { queueInsertResultSchema } from "@grimoire/core";
import { workspaceApi } from "../workspaces/api";
import { restoreComposerDraft } from "./composer/local-attachments";

type Action = "insert" | "edit";
type QueueState = {
  pending?: Action;
  notice?:
    | "queueRecovered"
    | "queueRecoveryFailed"
    | "insertQueueFailed"
    | "editQueueFailed";
};
export type QueueControls = Pick<
  PiRuntimeExtras,
  "queue" | "clearQueue" | "refresh"
>;
export type QueueActions = QueueState & {
  dismiss: () => void;
  run: (action: Action, controls: QueueControls) => Promise<void>;
};

async function insert(workspaceId: string, id: string) {
  const result = await workspaceApi(
    workspaceId,
    `/pi/threads/${id}/queue/insert`,
    { method: "POST" },
  );
  return queueInsertResultSchema.parse(result);
}

export function useQueueActions(
  workspaceId: string,
  runtimeRef: RefObject<AssistantRuntime | null>,
  localId: string,
  id: string,
) {
  const busy = useRef(new Set<string>());
  const [switchBlocked, setSwitchBlocked] = useState(false);
  const [states, setStates] = useState<Record<string, QueueState>>({});
  const state = states[id];
  function dismiss() {
    setStates((prev) => ({
      ...prev,
      [id]: { ...prev[id], notice: undefined },
    }));
  }

  useEffect(() => {
    if (state?.notice !== "queueRecovered") return;
    const composer = runtimeRef.current?.threads.getById(localId).composer;
    if (!composer) return;
    const draft = composer.getState();
    return composer.subscribe(() => {
      const next = composer.getState();
      if (
        next.text !== draft.text ||
        next.attachments.length !== draft.attachments.length
      )
        dismiss();
    });
  }, [runtimeRef, localId, id, state?.notice]);

  async function run(action: Action, { clearQueue, refresh }: QueueControls) {
    const runtime = runtimeRef.current;
    if (!runtime || busy.current.has(id)) return;
    busy.current.add(id);
    setStates((prev) => ({ ...prev, [id]: { ...prev[id], pending: action } }));
    const valid = () =>
      runtimeRef.current === runtime &&
      runtime.threads.getState().threadIds.includes(localId);
    let notice: QueueState["notice"];
    try {
      const result =
        action === "edit"
          ? { status: "edit" as const, recovered: await clearQueue() }
          : await insert(workspaceId, id);
      if (!valid() || (result.status !== "edit" && result.status !== "failed"))
        return;
      const queue = result.recovered;
      const text = queue && [...queue.steering, ...queue.followUp].join("\n\n");
      if (!text) {
        if (action === "insert") notice = "insertQueueFailed";
        return;
      }
      try {
        await restoreComposerDraft(
          runtime.threads.getById(localId).composer,
          text,
        );
      } catch {
        notice = "queueRecoveryFailed";
        return;
      }
      if (action === "insert") notice = "queueRecovered";
      if (valid() && runtime.threads.getState().mainThreadId === localId)
        document.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
    } catch {
      notice = action === "edit" ? "editQueueFailed" : "insertQueueFailed";
      // A failed clear can leave local-only messages outside the server snapshot.
      if (action === "insert" && valid()) void refresh().catch(() => {});
    } finally {
      busy.current.delete(id);
      if (!busy.current.size) setSwitchBlocked(false);
      const active = valid();
      setStates((prev) => {
        const next = { ...prev };
        const warning =
          prev[id]?.notice === "queueRecoveryFailed" &&
          (!notice || notice === "queueRecovered")
            ? "queueRecoveryFailed"
            : notice;
        if (active && warning) next[id] = { notice: warning };
        else delete next[id];
        return next;
      });
    }
  }

  function canSelectWorkspace(nextId: string) {
    if (nextId === workspaceId || !busy.current.size) return true;
    setSwitchBlocked(true);
    return false;
  }
  return {
    queueActions: { ...state, run, dismiss },
    canSelectWorkspace,
    switchBlocked,
  };
}
