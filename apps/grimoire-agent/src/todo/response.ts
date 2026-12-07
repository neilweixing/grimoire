import {
  deriveTodoBlocks,
  type TodoAction,
  type TodoDetails,
  type TodoState,
  type TodoTask,
} from "@grimoire/core";
import { sanitizeTodoText, type TodoMutationParams } from "./normalize.js";
import type { TodoOp } from "./state.js";

/**
 * Adapted from juicesharp/rpiv-todo (MIT License, Copyright (c) 2026 juicesharp).
 * Formats model-facing todo tool responses alongside structured `details` snapshots.
 */

function formatListLine(task: TodoTask): string {
  const block = task.blockedBy?.length
    ? ` ⛓ ${task.blockedBy.map((id) => `#${id}`).join(",")}`
    : "";
  const form =
    task.status === "in_progress" && task.activeForm
      ? ` (${sanitizeTodoText(task.activeForm)})`
      : "";
  return `[${task.status}] #${task.id} ${sanitizeTodoText(task.subject)}${form}${block}`;
}

function formatGetLines(task: TodoTask, state: TodoState): string {
  const blocks = deriveTodoBlocks(state.tasks).get(task.id) ?? [];
  const lines = [
    `#${task.id} [${task.status}] ${sanitizeTodoText(task.subject)}`,
  ];
  if (task.description)
    lines.push(`  description: ${sanitizeTodoText(task.description)}`);
  if (task.activeForm)
    lines.push(`  activeForm: ${sanitizeTodoText(task.activeForm)}`);
  if (task.blockedBy?.length)
    lines.push(
      `  blockedBy: ${task.blockedBy.map((id) => `#${id}`).join(", ")}`,
    );
  if (blocks.length)
    lines.push(`  blocks: ${blocks.map((id) => `#${id}`).join(", ")}`);
  if (task.owner) lines.push(`  owner: ${sanitizeTodoText(task.owner)}`);
  return lines.join("\n");
}

export function formatTodoContent(op: TodoOp, state: TodoState): string {
  switch (op.kind) {
    case "create":
      return op.taskIds
        .map((id) => {
          const created = state.tasks.find((task) => task.id === id);
          if (!created) return `Created #${id}`;
          return `Created #${created.id}: ${sanitizeTodoText(created.subject)} (pending)`;
        })
        .join("\n");
    case "update": {
      if (!op.changed)
        return `No change: #${op.id} already matches the requested values (status: ${op.toStatus})`;
      const transition =
        op.fromStatus !== op.toStatus
          ? ` (${op.fromStatus} → ${op.toStatus})`
          : "";
      return `Updated #${op.id}${transition}`;
    }
    case "delete":
      return `Deleted #${op.id}: ${sanitizeTodoText(op.subject)}`;
    case "clear":
      return `Cleared ${op.count} tasks`;
    case "list": {
      let view = state.tasks;
      if (!op.includeDeleted)
        view = view.filter((task) => task.status !== "deleted");
      if (op.statusFilter)
        view = view.filter((task) => task.status === op.statusFilter);
      return view.length === 0
        ? "No tasks"
        : view.map(formatListLine).join("\n");
    }
    case "get":
      return formatGetLines(op.task, state);
    case "error":
      return `Error: ${op.message}`;
  }
}

export function buildTodoToolResult(
  action: TodoAction,
  params: TodoMutationParams,
  state: TodoState,
  op: TodoOp,
): { content: Array<{ type: "text"; text: string }>; details: TodoDetails } {
  const text = formatTodoContent(op, state);
  const details: TodoDetails = {
    action,
    params: params as Record<string, unknown>,
    tasks: state.tasks.map((task) => ({ ...task })),
    nextId: state.nextId,
    ...(op.kind === "error" ? { error: op.message } : {}),
  };
  return { content: [{ type: "text", text }], details };
}
