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
  attachmentReference,
  conversationsSchema,
  splitAttachmentReferences,
  skillSelectionErrorSchema,
  SkillReferenceError,
} from "@grimoire/core";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import { readStoredValue } from "../shared/storage";
import type { AssistantRuntime } from "@assistant-ui/react";
import { workspaceApi } from "../workspaces/api";
import { localAttachmentAdapter } from "./composer/local-attachments";
import { createGrimoirePiClient } from "./pi-client";

export function useGrimoireChat(workspaceId: string, workspacePath: string) {
  const { t, locale } = useI18n();
  const attachments = useMemo(
    () =>
      localAttachmentAdapter(workspaceId, {
        tooLarge: t("attachmentTooLarge"),
        uploadFailed: t("attachmentUploadFailed"),
      }),
    [workspaceId, locale],
  );
  const activeKey = `grimoire.pi.activeThread.${workspaceId}`;
  const [storageError, setError] = useState("");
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
              setError(rejected.data.error);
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
        const snapshot = await remote.createThread(input);
        const { id, createdAt } = snapshot.metadata;
        const timestamp = createdAt ?? new Date().toISOString();
        setLocalCreationTimes((previous) => ({ ...previous, [id]: timestamp }));
        return snapshot;
      },
      sendMessage: async (threadId, input) => {
        const owner = runtimeRef.current;
        await window.grimoireDesktop?.browser.command({
          action: "bind",
          context: { workspace: workspacePath, threadId },
        });
        try {
          await remote.sendMessage(threadId, input);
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
        // Title generation is metadata work and must not delay the agent response.
        void workspaceApi<{ title: string | null }>(
          workspaceId,
          `/pi/threads/${threadId}/title`,
          { method: "POST" },
        )
          .then(() => runtimeRef.current?.threads.reload())
          .catch(() => {});
      },
      listThreads: async (input) => {
        try {
          await migrate();
        } catch {
          setError(t("legacyImportFailed"));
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
    onError: (error) =>
      setError(error instanceof Error ? error.message : t("requestFailed")),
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
      const restored = splitAttachmentReferences(rejected.content);
      const draft = composer.getState().text;
      if (restored.text)
        composer.setText(
          draft ? `${restored.text}\n\n${draft}` : restored.text,
        );
      for (const file of restored.files) {
        if (composer.getState().attachments.some((item) => item.id === file.id))
          continue;
        void composer
          .addAttachment({
            id: file.id,
            type: "document",
            name: file.name,
            contentType: file.contentType,
            content: [{ type: "text", text: attachmentReference(file) }],
          })
          .catch((error) =>
            setError(
              error instanceof Error ? error.message : t("requestFailed"),
            ),
          );
      }
    }
    if (handled.size)
      setRejectedInputs((previous) =>
        previous.filter((entry) => !handled.has(entry)),
      );
  }, [rejectedInputs, runtime, list]);
  const report = (promise: Promise<unknown>) => {
    void promise.catch((error) =>
      setError(error instanceof Error ? error.message : t("requestFailed")),
    );
  };
  useEffect(() => {
    if (list.loadError) setError(t("requestFailed"));
  }, [list.loadError]);
  const ensureThread = async () =>
    (await runtime.threads.mainItem.initialize()).remoteId;
  return {
    runtime,
    isRunning,
    client,
    storageError,
    currentId: list.mainThreadId,
    currentRemoteId:
      list.threadItems[list.mainThreadId]?.remoteId ?? list.mainThreadId,
    conversations: list.threadIds.map((id) => ({
      id,
      remoteId: list.threadItems[id]?.remoteId ?? id,
      createdAt: localCreationTimes[list.threadItems[id]?.remoteId ?? id],
      title: list.threadItems[id]?.title || "",
    })),
    createChat: () => report(runtime.threads.switchToNewThread()),
    selectChat: (id: string) => report(runtime.threads.switchToThread(id)),
    deleteChat: (id: string) => runtime.threads.getItemById(id).delete(),
    ensureThread,
  };
}
