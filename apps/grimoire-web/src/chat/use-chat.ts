import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  createPiHttpClient,
  usePiRuntime,
  type PiClient,
} from "@assistant-ui/react-pi";
import {
  conversationsSchema,
  skillSelectionErrorSchema,
  SkillReferenceError,
  type ThinkingLevel,
} from "@grimoire/core";

export type DraftSelection = {
  model?: { provider: string; modelId: string };
  thinkingLevel?: ThinkingLevel;
};
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import { readStoredValue } from "../shared/storage";
import type { AssistantRuntime } from "@assistant-ui/react";
import { workspaceApi } from "../workspaces/api";
import {
  localAttachmentAdapter,
  restoreComposerDraft,
} from "./composer/local-attachments";
import { useQueueActions } from "./use-queue-actions";
import { createGrimoirePiClient } from "./pi-client";
import { formatChatError, type FormattedChatError } from "./chat-error";

export type ChatNoticeState = {
  message: string;
  details?: string;
  tone?: "danger" | "warning";
  dismissible?: boolean;
};

const WORKSPACE_ERROR_KEY = "__workspace__";

function threadIdFromUrl(input: RequestInfo | URL): string | undefined {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const match = /\/threads\/([^/?#]+)/.exec(url);
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function useGrimoireChat(workspaceId: string, workspacePath: string) {
  const { t, locale } = useI18n();
  const attachments = useMemo(
    () =>
      localAttachmentAdapter(workspaceId, {
        tooLarge: t("attachmentTooLarge"),
        uploadFailed: t("attachmentUploadFailed"),
      }),
    [workspaceId, locale, t],
  );
  const activeKey = `grimoire.pi.activeThread.${workspaceId}`;
  const [errorsByThread, setErrorsByThread] = useState<
    Record<string, FormattedChatError>
  >({});
  const tRef = useRef(t);
  tRef.current = t;
  const activeThreadRef = useRef<{ localId: string; remoteId?: string }>({
    localId: "",
  });
  const errorThreadIds = useRef(new WeakMap<object, string>());
  const tagThreadError = async <T>(
    threadId: string,
    action: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await action();
    } catch (error) {
      if (error && typeof error === "object")
        errorThreadIds.current.set(error, threadId);
      throw error;
    }
  };
  const setScopedError = (error: unknown, threadId?: string) => {
    const key = threadId || WORKSPACE_ERROR_KEY;
    const formatted = formatChatError(error, tRef.current);
    setErrorsByThread((previous) => ({ ...previous, [key]: formatted }));
  };
  const clearScopedError = (keys: readonly (string | undefined)[]) => {
    setErrorsByThread((previous) => {
      let next: Record<string, FormattedChatError> | undefined;
      for (const key of keys) {
        if (!key || !(key in previous)) continue;
        next ??= { ...previous };
        delete next[key];
      }
      return next ?? previous;
    });
  };
  const [activityRevision, setActivityRevision] = useState(0);
  const [initialThreadId] = useState(() => {
    try {
      return (
        localStorage.getItem(activeKey) ||
        (workspaceId === "default"
          ? localStorage.getItem("grimoire.pi.activeThread")
          : undefined) ||
        undefined
      );
    } catch {
      return undefined;
    }
  });
  const migration = useRef<Promise<void> | undefined>(undefined);
  const pendingDraftSelection = useRef<
    { selection: DraftSelection; applied: boolean } | undefined
  >(undefined);
  const runtimeRef = useRef<AssistantRuntime | null>(null);
  const [rejectedInputs, setRejectedInputs] = useState<
    {
      owner: AssistantRuntime;
      threadId: string;
      content: string;
    }[]
  >([]);
  const [localCreationTimes, setLocalCreationTimes] = useState<
    Record<string, string>
  >({});
  const client = useMemo<PiClient>(() => {
    const remote = createGrimoirePiClient(
      createPiHttpClient({
        fetchImpl: async (input, init) => {
          const headers = new Headers(init?.headers);
          if (!headers.has("Accept")) headers.set("Accept", "application/json");
          headers.set("Accept-Language", document.documentElement.lang);
          headers.set("X-Grimoire-Workspace", workspaceId);
          const response = await fetch(input, {
            ...init,
            headers,
            cache: "no-store",
          });
          if (response.status === 403) {
            const rejected = skillSelectionErrorSchema.safeParse(
              await response
                .clone()
                .json()
                .catch(() => undefined),
            );
            if (rejected.success) {
              const key =
                threadIdFromUrl(input) ??
                activeThreadRef.current.remoteId ??
                activeThreadRef.current.localId ??
                WORKSPACE_ERROR_KEY;
              setErrorsByThread((previous) => ({
                ...previous,
                [key]: formatChatError(rejected.data.error, tRef.current),
              }));
              throw new SkillReferenceError(rejected.data.error);
            }
          }
          return response;
        },
      }),
    );
    const migrate = () =>
      (migration.current ??= (async () => {
        // Retain the original browser data even after importing native Pi sessions.
        if (workspaceId !== "default") return;
        const raw = readStoredValue("conversations");
        if (!raw) return;
        for (const chat of conversationsSchema.parse(JSON.parse(raw))) {
          if (chat.messages.length)
            await api("/pi/import", {
              method: "POST",
              body: JSON.stringify(chat),
            });
        }
      })());
    return {
      ...remote,
      createThread: async (input) => {
        const pending = pendingDraftSelection.current;
        pendingDraftSelection.current = undefined;
        const selection = pending?.selection;
        const snapshot = await remote.createThread(input);
        const { id, createdAt } = snapshot.metadata;
        const timestamp = createdAt ?? new Date().toISOString();
        setLocalCreationTimes((previous) => ({ ...previous, [id]: timestamp }));
        if (selection?.model) await remote.setModel(id, selection.model);
        if (selection?.thinkingLevel && selection.thinkingLevel !== "off") {
          if (selection.thinkingLevel === "max")
            await workspaceApi(workspaceId, `/pi/threads/${id}/thinking`, {
              method: "POST",
              body: JSON.stringify({ level: selection.thinkingLevel }),
            });
          else await remote.setThinkingLevel(id, selection.thinkingLevel);
        }
        if (pending) pending.applied = true;
        return selection?.model ||
          (selection?.thinkingLevel && selection.thinkingLevel !== "off")
          ? remote.getThread(id)
          : snapshot;
      },
      getThread: (threadId) =>
        tagThreadError(threadId, () => remote.getThread(threadId)),
      cancelRun: (threadId) =>
        tagThreadError(threadId, () => remote.cancelRun(threadId)),
      ...(remote.clearQueue
        ? {
            clearQueue: (threadId: string) =>
              tagThreadError(threadId, () => remote.clearQueue!(threadId)),
          }
        : {}),
      setModel: (threadId, input) =>
        tagThreadError(threadId, () => remote.setModel(threadId, input)),
      setThinkingLevel: (threadId, level) =>
        tagThreadError(threadId, () =>
          remote.setThinkingLevel(threadId, level),
        ),
      respondToHostUiRequest: (threadId, response) =>
        tagThreadError(threadId, () =>
          remote.respondToHostUiRequest(threadId, response),
        ),
      sendMessage: async (threadId, input) => {
        const owner = runtimeRef.current;
        clearScopedError([threadId]);
        await window.grimoireDesktop?.browser.command({
          action: "bind",
          context: { workspace: workspacePath, threadId },
        });
        try {
          await tagThreadError(threadId, () =>
            remote.sendMessage(threadId, input),
          );
        } catch (error) {
          // Resolve the remote ID after React publishes the initialized thread.
          if (
            error instanceof SkillReferenceError &&
            owner === runtimeRef.current &&
            owner
          )
            setRejectedInputs((previous) => [
              ...previous,
              { owner, threadId, content: input.content },
            ]);
          throw error;
        }
        setActivityRevision((revision) => revision + 1);
        // Title generation is metadata work and must not delay the agent response.
        // The catalog SSE stream publishes the new title, so no full reload is needed.
        void workspaceApi<{ title: string | null }>(
          workspaceId,
          `/pi/threads/${threadId}/title`,
          { method: "POST" },
        ).catch(() => {});
      },
      listThreads: async (input) => {
        try {
          await migrate();
        } catch {
          setErrorsByThread((previous) => ({
            ...previous,
            [WORKSPACE_ERROR_KEY]: {
              message: tRef.current("legacyImportFailed"),
            },
          }));
        }
        return remote.listThreads(input);
      },
    };
  }, [workspaceId, workspacePath]);
  const runtime = usePiRuntime({
    client,
    adapters: { attachments },
    initialThreadId,
    onThreadIdChange: (id) => {
      try {
        if (id) localStorage.setItem(activeKey, id);
        else localStorage.removeItem(activeKey);
      } catch {}
    },
    onError: (error) => {
      if (error instanceof SkillReferenceError) return;
      const originThreadId =
        error && typeof error === "object"
          ? errorThreadIds.current.get(error)
          : undefined;
      setScopedError(
        error,
        originThreadId ||
          activeThreadRef.current.remoteId ||
          activeThreadRef.current.localId ||
          undefined,
      );
    },
  });
  const list = useSyncExternalStore(
    runtime.threads.subscribe,
    runtime.threads.getState,
    runtime.threads.getState,
  );
  const isRunning = useSyncExternalStore(
    runtime.thread.subscribe,
    () => runtime.thread.getState().isRunning,
    () => false,
  );
  useEffect(() => {
    runtimeRef.current = runtime;
    return () => {
      runtimeRef.current = null;
    };
  }, [runtime]);
  const reportError = (error: unknown) =>
    setScopedError(
      error,
      activeThreadRef.current.remoteId ||
        activeThreadRef.current.localId ||
        undefined,
    );
  useEffect(() => {
    const handled = new Set<(typeof rejectedInputs)[number]>();
    for (const rejected of rejectedInputs) {
      if (rejected.owner !== runtime) {
        handled.add(rejected);
        continue;
      }
      const localId = list.threadIds.find(
        (id) => (list.threadItems[id]?.remoteId ?? id) === rejected.threadId,
      );
      if (!localId) {
        // A new thread can still be waiting for its remote-ID mapping. A removed
        // thread must never be recreated just to restore its rejected input.
        if (
          !list.isLoading &&
          !Object.values(list.threadItems).some((item) => !item.remoteId)
        )
          handled.add(rejected);
        continue;
      }
      handled.add(rejected);
      const composer = runtime.threads.getById(localId).composer;
      void restoreComposerDraft(composer, rejected.content).catch((error) =>
        setScopedError(error, rejected.threadId),
      );
    }
    if (handled.size)
      setRejectedInputs((previous) =>
        previous.filter((entry) => !handled.has(entry)),
      );
  }, [rejectedInputs, runtime, list]);
  const report = (promise: Promise<unknown>) => {
    void promise.catch(reportError);
  };
  useEffect(() => {
    if (list.loadError)
      setErrorsByThread((previous) => ({
        ...previous,
        [WORKSPACE_ERROR_KEY]: { message: tRef.current("requestFailed") },
      }));
  }, [list.loadError]);
  const ensureThread = async (selection?: DraftSelection) => {
    const pending = selection ? { selection, applied: false } : undefined;
    pendingDraftSelection.current = pending;
    try {
      const id = (await runtime.threads.mainItem.initialize()).remoteId;
      // A concurrent initialize() can finish without calling createThread() for
      // this selection; apply it as a fallback so model/thinking are not lost.
      if (pending && !pending.applied) {
        if (pending.selection.model)
          await client.setModel(id, pending.selection.model);
        if (
          pending.selection.thinkingLevel &&
          pending.selection.thinkingLevel !== "off"
        ) {
          if (pending.selection.thinkingLevel === "max")
            await workspaceApi(workspaceId, `/pi/threads/${id}/thinking`, {
              method: "POST",
              body: JSON.stringify({ level: pending.selection.thinkingLevel }),
            });
          else
            await client.setThinkingLevel(id, pending.selection.thinkingLevel);
        }
      }
      return id;
    } finally {
      if (pendingDraftSelection.current === pending)
        pendingDraftSelection.current = undefined;
    }
  };
  const currentRemoteId =
    list.threadItems[list.mainThreadId]?.remoteId ?? list.mainThreadId;
  activeThreadRef.current = {
    localId: list.mainThreadId,
    remoteId: list.threadItems[list.mainThreadId]?.remoteId,
  };
  const { queueActions, canSelectWorkspace, switchBlocked } = useQueueActions(
    workspaceId,
    runtimeRef,
    list.mainThreadId,
    currentRemoteId,
  );
  const visibleError =
    errorsByThread[currentRemoteId] ??
    errorsByThread[list.mainThreadId] ??
    errorsByThread[WORKSPACE_ERROR_KEY] ??
    null;
  const dismissNotice = () => {
    if (errorsByThread[currentRemoteId] || errorsByThread[list.mainThreadId])
      clearScopedError([currentRemoteId, list.mainThreadId]);
    else clearScopedError([WORKSPACE_ERROR_KEY]);
  };
  const notice: ChatNoticeState | null = switchBlocked
    ? { message: t("queueSwitchBlocked"), tone: "warning", dismissible: false }
    : visibleError
      ? {
          message: visibleError.message,
          ...(visibleError.details ? { details: visibleError.details } : {}),
          tone: "danger",
          dismissible: true,
        }
      : null;
  return {
    runtime,
    activityRevision,
    isRunning,
    client,
    canSelectWorkspace,
    notice,
    dismissNotice,
    currentId: list.mainThreadId,
    queueActions,
    currentRemoteId,
    conversations: list.threadIds.map((id) => ({
      id,
      remoteId: list.threadItems[id]?.remoteId ?? id,
      createdAt: localCreationTimes[list.threadItems[id]?.remoteId ?? id],
      title: list.threadItems[id]?.title || "",
    })),
    createChat: () => report(runtime.threads.switchToNewThread()),
    selectChat: (id: string) => report(runtime.threads.switchToThread(id)),
    deleteChat: (id: string) => {
      clearScopedError([id, list.threadItems[id]?.remoteId]);
      return runtime.threads.getItemById(id).delete();
    },
    ensureThread,
  };
}
