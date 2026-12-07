import {
  EMPTY_TODO_STATE,
  LEGACY_TODO_STATE_ENTRY_TYPE,
  TODO_STATE_ENTRY_TYPE,
  TODO_TOOL_NAME,
  todoDetailsSchema,
  type TodoDetails,
  type TodoState,
} from "@grimoire/core";

/**
 * Adapted from juicesharp/rpiv-todo (MIT License, Copyright (c) 2026 juicesharp).
 * Reconstructs the latest valid todo snapshot along a Pi session branch.
 */

export function isTodoDetails(value: unknown): value is TodoDetails {
  return todoDetailsSchema.safeParse(value).success;
}

function cloneState(details: TodoDetails): TodoState {
  return {
    tasks: details.tasks.map((task) => ({ ...task })),
    nextId: details.nextId,
  };
}

export function replayTodosFromBranch(branch: Iterable<unknown>): TodoState {
  let latest: TodoState | undefined;
  for (const entry of branch) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as {
      type?: string;
      customType?: string;
      data?: unknown;
      message?: { role?: string; toolName?: string; details?: unknown };
    };
    if (item.type === "custom") {
      if (
        (item.customType === TODO_STATE_ENTRY_TYPE ||
          item.customType === LEGACY_TODO_STATE_ENTRY_TYPE) &&
        isTodoDetails(item.data) &&
        item.data.error === undefined
      ) {
        latest = cloneState(item.data);
      }
      continue;
    }
    if (item.type !== "message") continue;
    const message = item.message;
    if (
      message?.role === "toolResult" &&
      message.toolName === TODO_TOOL_NAME &&
      isTodoDetails(message.details) &&
      message.details.error === undefined
    ) {
      latest = cloneState(message.details);
    }
  }
  return latest ?? { tasks: [], nextId: EMPTY_TODO_STATE.nextId };
}
