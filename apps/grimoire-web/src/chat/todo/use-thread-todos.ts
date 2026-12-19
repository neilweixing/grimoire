import { useEffect, useMemo, useState } from "react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import {
  EMPTY_TODO_STATE,
  TODO_TOOL_NAME,
  hasNestedTodoMutation,
  selectTodoCounts,
  selectVisibleTodos,
  threadTodosResponseSchema,
  todoDetailsSchema,
  todosFromMessages,
  type TodoState,
} from "@grimoire/core";
import { useWorkspace } from "../../workspaces/context";
import { workspaceApi } from "../../workspaces/api";

export type ThreadTodoExecutionState =
  | "running"
  | "waiting"
  | "cancelled"
  | "interrupted"
  | "unfinished"
  | "completed";

export function useThreadTodos() {
  const { metadata, status, state, hostUiRequests } = usePiRuntimeExtras();
  const workspace = useWorkspace();
  const key = `${workspace.id}:${metadata.id}`;
  const validId = Boolean(metadata.id && !metadata.id.startsWith("__"));

  const {
    fromMessages,
    todoCount,
    codemodeCount,
    lastUserIndex,
    lastTodoMutationIndex,
  } = useMemo(() => {
    let todos = 0;
    let codemode = 0;
    let userIndex = -1;
    let todoMutationIndex = -1;
    for (let index = 0; index < state.messages.length; index++) {
      const message = state.messages[index];
      if (!message) continue;
      if (message.role === "user") {
        userIndex = index;
        continue;
      }
      if (message.role !== "toolResult") continue;
      if (message.toolName === TODO_TOOL_NAME) {
        todos++;
        const parsed = todoDetailsSchema.safeParse(message.details);
        if (
          parsed.success &&
          parsed.data.error === undefined &&
          parsed.data.action !== "list" &&
          parsed.data.action !== "get"
        ) {
          todoMutationIndex = index;
        }
      } else if (message.toolName === "codemode") {
        codemode++;
        if (
          hasNestedTodoMutation(
            "nestedCalls" in message ? message.nestedCalls : undefined,
          )
        ) {
          todoMutationIndex = index;
        }
      }
    }
    return {
      fromMessages: todosFromMessages(state.messages as never),
      todoCount: todos,
      codemodeCount: codemode,
      lastUserIndex: userIndex,
      lastTodoMutationIndex: todoMutationIndex,
    };
  }, [state.messages]);

  const runningCodemode = useMemo(
    () =>
      Object.values(state.toolExecutions).some(
        (tool) => tool.toolName === "codemode" && tool.status === "running",
      ),
    [state.toolExecutions],
  );

  const [synced, setSynced] = useState<{
    key: string;
    todoCount: number;
    codemodeCount: number;
    state: TodoState;
  }>();

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const value = threadTodosResponseSchema.parse(
          await workspaceApi(workspace.id, `/pi/threads/${metadata.id}/todos`, {
            signal: controller.signal,
          }),
        );
        if (!controller.signal.aborted) {
          setSynced({
            key,
            todoCount,
            codemodeCount,
            state: value,
          });
        }
      } catch {
        // Ignore transient network or unready-thread errors; transcript fallback stays active.
      } finally {
        if (!controller.signal.aborted && runningCodemode)
          timer = setTimeout(() => void load(), 1500);
      }
    };

    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    validId,
    workspace.id,
    metadata.id,
    key,
    status,
    todoCount,
    codemodeCount,
    state.compaction.active,
    runningCodemode,
  ]);

  const todoState = useMemo(() => {
    if (
      synced?.key === key &&
      synced.todoCount === todoCount &&
      synced.codemodeCount === codemodeCount
    ) {
      return synced.state;
    }
    if (fromMessages && (synced?.key !== key || todoCount > synced.todoCount)) {
      return fromMessages;
    }
    if (synced?.key === key) return synced.state;
    return fromMessages ?? EMPTY_TODO_STATE;
  }, [synced, key, todoCount, codemodeCount, fromMessages]);

  const tasks = useMemo(() => selectVisibleTodos(todoState), [todoState]);
  const counts = useMemo(() => selectTodoCounts(todoState), [todoState]);

  const executionState: ThreadTodoExecutionState = useMemo(() => {
    if (counts.total > 0 && counts.completed === counts.total)
      return "completed";
    if (hostUiRequests.length > 0) return "waiting";
    if (status === "running" || state.retry.active || state.compaction.active)
      return "running";
    const lastAssistant = [...state.messages]
      .reverse()
      .find((message) => message.role === "assistant");
    const stopReason =
      lastAssistant && "stopReason" in lastAssistant
        ? lastAssistant.stopReason
        : undefined;
    if (stopReason === "aborted" && status !== "failed") return "cancelled";
    if (status === "failed" || stopReason === "error") {
      return "interrupted";
    }
    return "unfinished";
  }, [
    counts.total,
    counts.completed,
    hostUiRequests.length,
    status,
    state.messages,
    state.retry.active,
    state.compaction.active,
  ]);

  const todoSignature = useMemo(() => JSON.stringify(todoState), [todoState]);
  const hasSynced = synced?.key === key;
  const hasTodoData = hasSynced || fromMessages !== undefined;
  const initialTurnUserIndex =
    lastUserIndex < 0 || lastTodoMutationIndex > lastUserIndex
      ? lastUserIndex
      : -1;

  const [observed, setObserved] = useState<{
    key: string;
    signature: string;
    turnUserIndex: number;
    hasSynced: boolean;
  }>();

  let currentObserved = observed;
  if (hasTodoData) {
    if (observed?.key !== key) {
      currentObserved = {
        key,
        signature: todoSignature,
        turnUserIndex: initialTurnUserIndex,
        hasSynced,
      };
      setObserved(currentObserved);
    } else if (!observed.hasSynced && hasSynced) {
      // Initial backend sync may reconcile historical codemode mutations;
      // derive turn freshness from message order rather than treating the
      // first sync as a live mutation in the current turn.
      currentObserved = {
        key,
        signature: todoSignature,
        turnUserIndex:
          observed.signature === todoSignature
            ? observed.turnUserIndex
            : initialTurnUserIndex,
        hasSynced: true,
      };
      setObserved(currentObserved);
    } else if (observed.signature !== todoSignature) {
      currentObserved = {
        key,
        signature: todoSignature,
        turnUserIndex: lastUserIndex,
        hasSynced: observed.hasSynced || hasSynced,
      };
      setObserved(currentObserved);
    }
  }

  const hidden =
    executionState === "completed" &&
    lastUserIndex >= 0 &&
    lastTodoMutationIndex < lastUserIndex &&
    (currentObserved?.key === key
      ? lastUserIndex > currentObserved.turnUserIndex
      : lastTodoMutationIndex < lastUserIndex);

  return {
    threadKey: key,
    tasks,
    counts,
    executionState,
    hidden,
  };
}
