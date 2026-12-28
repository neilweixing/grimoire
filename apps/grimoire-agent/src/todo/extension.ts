import { Type, type Static, type TUnsafe } from "typebox";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  TODO_STATE_ENTRY_TYPE,
  TODO_TOOL_NAME,
  type TodoAction,
} from "@grimoire/core";
import { prepareTodoArguments, type TodoMutationParams } from "./normalize.js";
import { replayTodosFromBranch } from "./replay.js";
import { buildTodoToolResult } from "./response.js";
import { applyTodoMutation, changesTodoState } from "./state.js";
import { TodoStore } from "./store.js";
import type { ToolExecutionGate } from "../execution/tool-execution-gate.js";

/**
 * Adapted from juicesharp/rpiv-todo (MIT License, Copyright (c) 2026 juicesharp).
 * Registers the Grimoire-native `todo` tool and branch replay lifecycle hooks
 * without TUI widgets, terminal keybindings, or external config dependencies.
 */

function StringEnum<const T extends readonly string[]>(
  values: T,
  options?: { description?: string },
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({ type: "string", enum: values, ...options });
}

const CreateTaskInputSchema = Type.Object({
  subject: Type.String({ description: "Task subject line" }),
  description: Type.Optional(
    Type.String({
      description:
        "Optional task note; omit by default unless preserving details across turns or compaction",
    }),
  ),
  activeForm: Type.Optional(
    Type.String({
      description:
        "Present-continuous label shown while status is in_progress (e.g. 'writing tests')",
    }),
  ),
  blockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description:
        "Existing task ids this item waits on. Cannot name another item in this same batch; create the prerequisite first, then the dependent with blockedBy.",
    }),
  ),
  owner: Type.Optional(
    Type.String({ description: "Agent/owner assigned to this task" }),
  ),
  metadata: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description: "Arbitrary metadata",
    }),
  ),
});

export const TodoParamsSchema = Type.Object({
  action: StringEnum(
    ["create", "update", "list", "get", "delete", "clear"] as const,
    {
      description:
        "Required in every call — the operation to perform: create (one task by subject, or several with tasks[]), update (change an existing task by id), list, get (one task by id), delete (tombstone by id), clear (reset all).",
    },
  ),
  subject: Type.Optional(
    Type.String({
      description:
        "Task subject line (required for create unless tasks[] is set)",
    }),
  ),
  description: Type.Optional(
    Type.String({
      description:
        "Optional task note; omit by default unless preserving details across turns or compaction",
    }),
  ),
  activeForm: Type.Optional(
    Type.String({
      description:
        "Present-continuous label shown while status is in_progress (e.g. 'writing tests')",
    }),
  ),
  status: Type.Optional(
    StringEnum(["pending", "in_progress", "completed", "deleted"] as const, {
      description:
        "Set this task's status (update): one of pending, in_progress, completed, deleted. When action is list, filters returned tasks by this status.",
    }),
  ),
  blockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description: "Initial blockedBy ids (create only)",
    }),
  ),
  addBlockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description: "Task ids to add to blockedBy (update only, additive merge)",
    }),
  ),
  removeBlockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description:
        "Task ids to remove from blockedBy (update only, additive merge)",
    }),
  ),
  owner: Type.Optional(
    Type.String({ description: "Agent/owner assigned to this task" }),
  ),
  metadata: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description:
        "Arbitrary metadata; pass null value for a key to delete that key on update",
    }),
  ),
  id: Type.Optional(
    Type.Number({
      description: "Task id (required for update, get, delete)",
    }),
  ),
  includeDeleted: Type.Optional(
    Type.Boolean({
      description:
        "If true, list action returns deleted (tombstoned) tasks as well. Default: false.",
    }),
  ),
  tasks: Type.Optional(
    Type.Array(CreateTaskInputSchema, {
      description:
        "Batch create: independent tasks in one call, one-of with subject. The whole list is validated then committed together. Items cannot blockedBy each other; create the prerequisite first, then the dependent with blockedBy.",
    }),
  ),
});

export type TodoParams = Static<typeof TodoParamsSchema>;

export const TODO_PROMPT_SNIPPET =
  "Manage a task list to track multi-step progress";

export const TODO_PROMPT_GUIDELINES: string[] = [
  "Use `todo` for complex work with 3+ steps, when the user gives you a list of tasks, or immediately after receiving new instructions to capture requirements. Skip it for single trivial tasks and purely conversational requests.",
  "When starting a new unrelated multi-step request after all previous tasks are completed, call `clear` before creating the new tasks so finished items from earlier turns do not carry over.",
  "When starting a task from the todo list, mark it in_progress BEFORE beginning work, and continue executing work in the same turn or immediately after — do not stop with only a status announcement. Mark it completed IMMEDIATELY when done; never batch completions, and keep at most one task in_progress at a time.",
  "Never mark a task completed if tests are failing, the implementation is partial, or you hit unresolved errors — keep it in_progress and create a new task for the blocker instead.",
  "Before finishing your final response, ensure all finished tasks are marked completed. If you must pause and wait for user input or approval, clearly explain what is needed in your response.",
  "Task status is a 4-state machine: pending → in_progress → completed, plus deleted as a tombstone. Pass activeForm (present-continuous label, e.g. 'researching existing tool') when marking in_progress.",
  'To change a task\'s status, call update with the task id and the target status, e.g. {"action":"update","id":3,"status":"completed"} or {"action":"update","id":3,"status":"in_progress","activeForm":"writing tests"}.',
  "Use blockedBy to express dependencies (A is blocked by B). On create, pass blockedBy as the initial set. On update, use addBlockedBy / removeBlockedBy (additive merge). Cycles are rejected.",
  "To create several independent tasks at once, pass create with tasks: [{subject}, ...]. Do not also pass subject. tasks[] cannot blockedBy each other; create prerequisites first if dependencies are needed.",
  "list hides tombstoned (deleted) tasks by default; pass includeDeleted:true to see them. Pass status to filter by a single status.",
  "Subject must be short and imperative (e.g. 'Research existing tool'); activeForm is a present-continuous label shown while in_progress. Omit description by default — only set it when preserving acceptance criteria, target paths, or blocker context across turns or compaction.",
];

function isStaleCtxError(error: unknown): boolean {
  return /stale after session replacement/.test(String(error));
}

function safeSessionId(ctx: ExtensionContext): string | undefined {
  try {
    return ctx.sessionManager.getSessionId();
  } catch (error) {
    if (!isStaleCtxError(error)) throw error;
    return undefined;
  }
}

export function attachTodoExtension(
  pi: ExtensionAPI,
  store: TodoStore,
  isCurrent: () => boolean = () => true,
  gate?: ToolExecutionGate,
) {
  const owners = new Map<string, ExtensionAPI>();

  pi.registerTool({
    name: TODO_TOOL_NAME,
    label: "Todo",
    description:
      "Manage a task list for tracking multi-step progress. Actions: create (new task, or several independent tasks at once via tasks[]), update (change status/fields/dependencies), list (all tasks, optionally filtered by status), get (single task details), delete (tombstone), clear (reset all). Status: pending → in_progress → completed, plus deleted tombstone.",
    promptSnippet: TODO_PROMPT_SNIPPET,
    promptGuidelines: TODO_PROMPT_GUIDELINES,
    parameters: TodoParamsSchema,
    executionMode: gate ? "parallel" : "sequential",
    prepareArguments: (args) => prepareTodoArguments<TodoParams>(args),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      if (!isCurrent()) throw new Error("Session is no longer active.");
      const sessionId = ctx.sessionManager.getSessionId();
      const run = async () => {
        signal?.throwIfAborted();
        if (!isCurrent()) throw new Error("Session is no longer active.");
        const action = params.action as TodoAction;
        const mutationParams = params as unknown as TodoMutationParams;
        const result = applyTodoMutation(
          store.get(sessionId),
          action,
          mutationParams,
        );
        if (changesTodoState(result.op)) store.set(sessionId, result.state);
        const toolResult = buildTodoToolResult(
          action,
          mutationParams,
          result.state,
          result.op,
        );
        if (changesTodoState(result.op))
          pi.appendEntry(TODO_STATE_ENTRY_TYPE, toolResult.details);
        return toolResult;
      };
      return gate ? gate.run(sessionId, "write", signal, run) : run();
    },
  });

  const replaySession = (ctx: ExtensionContext) => {
    if (!isCurrent()) return;
    try {
      const id = ctx.sessionManager.getSessionId();
      owners.set(id, pi);
      store.set(id, replayTodosFromBranch(ctx.sessionManager.getBranch()));
    } catch (error) {
      if (!isStaleCtxError(error)) throw error;
    }
  };

  pi.on("session_start", (_event, ctx) => replaySession(ctx));
  pi.on("session_compact", (_event, ctx) => replaySession(ctx));
  pi.on("session_tree", (_event, ctx) => replaySession(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    const id = safeSessionId(ctx);
    if (id && owners.get(id) === pi) {
      owners.delete(id);
      store.delete(id);
    }
  });
}
