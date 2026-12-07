import { useEffect, useMemo, useState } from "react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import {
  EMPTY_TODO_STATE,
  TODO_TOOL_NAME,
  selectTodoCounts,
  selectVisibleTodos,
  threadTodosResponseSchema,
  todosFromMessages,
  type TodoState,
} from "@grimoire/core";
import { useWorkspace } from "../../workspaces/context";
import { workspaceApi } from "../../workspaces/api";

export type ThreadTodoExecutionState =
  "running" | "waiting" | "interrupted" | "unfinished" | "completed";

export function useThreadTodos() {
  const { metadata, status, state, hostUiRequests } = usePiRuntimeExtras();
  const workspace = useWorkspace();
  const key = `${workspace.id}:${metadata.id}`;
  const validId = Boolean(metadata.id && !metadata.id.startsWith("__"));

  const { fromMessages, todoCount, codemodeCount } = useMemo(() => {
    let todos = 0;
    let codemode = 0;
    for (const message of state.messages) {
      if (message.role !== "toolResult") continue;
      if (message.toolName === TODO_TOOL_NAME) todos++;
      else if (message.toolName === "codemode") codemode++;
    }
    return {
      fromMessages: todosFromMessages(state.messages as never),
      todoCount: todos,
      codemodeCount: codemode,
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
    if (status === "running") return "running";
    const lastAssistant = [...state.messages]
      .reverse()
      .find((message) => message.role === "assistant");
    const stopReason =
      lastAssistant && "stopReason" in lastAssistant
        ? lastAssistant.stopReason
        : undefined;
    if (
      status === "failed" ||
      state.lastError !== undefined ||
      stopReason === "error" ||
      stopReason === "aborted"
    ) {
      return "interrupted";
    }
    return "unfinished";
  }, [
    counts.total,
    counts.completed,
    hostUiRequests.length,
    status,
    state.messages,
    state.lastError,
  ]);

  return {
    threadKey: key,
    tasks,
    counts,
    executionState,
  };
}
