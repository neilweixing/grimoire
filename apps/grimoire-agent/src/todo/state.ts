import type {
  TodoAction,
  TodoState,
  TodoStatus,
  TodoTask,
} from "@grimoire/core";
import type { TodoMutationParams } from "./normalize.js";

/**
 * Adapted from juicesharp/rpiv-todo (MIT License, Copyright (c) 2026 juicesharp).
 * Pure 4-state task reducer with DAG cycle detection and no-op update detection.
 */

export const VALID_TODO_TRANSITIONS: Record<
  TodoStatus,
  ReadonlySet<TodoStatus>
> = {
  pending: new Set(["in_progress", "completed", "deleted"]),
  in_progress: new Set(["pending", "completed", "deleted"]),
  completed: new Set(["deleted"]),
  deleted: new Set(),
};

export function isTodoTransitionValid(
  from: TodoStatus,
  to: TodoStatus,
): boolean {
  if (from === to) return true;
  return VALID_TODO_TRANSITIONS[from].has(to);
}

export function detectTodoCycle(
  taskList: readonly TodoTask[],
  taskId: number,
  newBlockedBy: readonly number[],
): boolean {
  const edges = new Map<number, number[]>();
  for (const task of taskList) {
    edges.set(
      task.id,
      task.id === taskId
        ? [...new Set(newBlockedBy)]
        : task.blockedBy
          ? [...task.blockedBy]
          : [],
    );
  }

  const visiting = new Set<number>();
  const visited = new Set<number>();
  const hasCycleFrom = (node: number): boolean => {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const dep of edges.get(node) ?? []) {
      if (hasCycleFrom(dep)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  };

  for (const node of edges.keys()) {
    if (hasCycleFrom(node)) return true;
  }
  return false;
}

export type TodoOp =
  | { kind: "create"; taskIds: number[] }
  | {
      kind: "update";
      id: number;
      fromStatus: TodoStatus;
      toStatus: TodoStatus;
      changed: boolean;
    }
  | { kind: "delete"; id: number; subject: string }
  | { kind: "list"; statusFilter?: TodoStatus; includeDeleted: boolean }
  | { kind: "get"; task: TodoTask }
  | { kind: "clear"; count: number }
  | { kind: "error"; message: string };

export type ApplyTodoResult = {
  state: TodoState;
  op: TodoOp;
};

export function changesTodoState(op: TodoOp): boolean {
  switch (op.kind) {
    case "create":
    case "delete":
    case "clear":
      return true;
    case "update":
      return op.changed;
    case "list":
    case "get":
    case "error":
      return false;
  }
}

const BATCH_ITEM_FIELDS = [
  "description",
  "activeForm",
  "blockedBy",
  "owner",
  "metadata",
] as const;

function errorResult(state: TodoState, message: string): ApplyTodoResult {
  return { state, op: { kind: "error", message } };
}

function asCreateItem(value: unknown): TodoMutationParams | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  return value as TodoMutationParams;
}

function buildCreatedTask(
  id: number,
  spec: TodoMutationParams,
  subject: string,
): TodoTask {
  const newTask: TodoTask = {
    id,
    subject,
    status: "pending",
  };
  if (spec.description) newTask.description = spec.description;
  if (spec.activeForm) newTask.activeForm = spec.activeForm;
  if (spec.blockedBy?.length) newTask.blockedBy = [...new Set(spec.blockedBy)];
  if (spec.owner) newTask.owner = spec.owner;
  if (spec.metadata) newTask.metadata = { ...spec.metadata };
  return newTask;
}

function validateCreateBlockedBy(
  state: TodoState,
  blockedBy: number[] | undefined,
  siblingIds: ReadonlySet<number>,
): string | undefined {
  if (!blockedBy?.length) return undefined;
  for (const dep of blockedBy) {
    if (!Number.isSafeInteger(dep) || dep < 1)
      return `blockedBy: invalid task id ${String(dep)}`;
    if (siblingIds.has(dep))
      return `blockedBy: #${dep} is another item in this batch; create the prerequisite first, then the dependent with blockedBy`;
    const depTask = state.tasks.find((task) => task.id === dep);
    if (!depTask) return `blockedBy: #${dep} not found`;
    if (depTask.status === "deleted") return `blockedBy: #${dep} is deleted`;
  }
  return undefined;
}

function sameNumberList(
  a: number[] | undefined,
  b: number[] | undefined,
): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((value, index) => value === y[index]);
}

function sameRecord(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function taskChanged(before: TodoTask, after: TodoTask): boolean {
  return (
    before.subject !== after.subject ||
    before.status !== after.status ||
    before.description !== after.description ||
    before.activeForm !== after.activeForm ||
    before.owner !== after.owner ||
    !sameNumberList(before.blockedBy, after.blockedBy) ||
    !sameRecord(before.metadata, after.metadata)
  );
}

export function applyTodoMutation(
  state: TodoState,
  action: TodoAction,
  params: TodoMutationParams,
): ApplyTodoResult {
  switch (action) {
    case "create": {
      const batch = params.tasks;
      if (Array.isArray(batch) && params.subject !== undefined)
        return errorResult(
          state,
          "create requires subject or tasks[], not both",
        );

      if (Array.isArray(batch)) {
        const topLevel = BATCH_ITEM_FIELDS.filter(
          (field) => params[field] !== undefined,
        );
        if (topLevel.length) {
          return errorResult(
            state,
            `create with tasks[] takes ${topLevel.join(", ")} on each item, not at the top level`,
          );
        }
        if (batch.length === 0)
          return errorResult(state, "tasks[] must be non-empty");
        const items: Array<{ spec: TodoMutationParams; subject: string }> = [];
        for (let index = 0; index < batch.length; index++) {
          const spec = asCreateItem(batch[index]);
          const subject = spec?.subject;
          if (!spec || !subject?.trim()) {
            return errorResult(
              state,
              `tasks[${index}]: subject required for create`,
            );
          }
          items.push({ spec, subject });
        }
        const siblingIds = new Set(
          items.map((_, index) => state.nextId + index),
        );
        for (const item of items) {
          const blockedError = validateCreateBlockedBy(
            state,
            item.spec.blockedBy,
            siblingIds,
          );
          if (blockedError) return errorResult(state, blockedError);
        }
        const created = items.map((item, index) =>
          buildCreatedTask(state.nextId + index, item.spec, item.subject),
        );
        return {
          state: {
            tasks: [...state.tasks, ...created],
            nextId: state.nextId + created.length,
          },
          op: { kind: "create", taskIds: created.map((task) => task.id) },
        };
      }

      if (!params.subject?.trim())
        return errorResult(state, "subject required for create");
      const blockedError = validateCreateBlockedBy(
        state,
        params.blockedBy,
        new Set(),
      );
      if (blockedError) return errorResult(state, blockedError);
      const newTask = buildCreatedTask(state.nextId, params, params.subject);
      return {
        state: {
          tasks: [...state.tasks, newTask],
          nextId: state.nextId + 1,
        },
        op: { kind: "create", taskIds: [newTask.id] },
      };
    }

    case "update": {
      if (params.id === undefined)
        return errorResult(state, "id required for update");
      if (!Number.isSafeInteger(params.id) || params.id < 1)
        return errorResult(state, `invalid task id: ${String(params.id)}`);
      const idx = state.tasks.findIndex((task) => task.id === params.id);
      if (idx === -1) return errorResult(state, `#${params.id} not found`);
      const current = state.tasks[idx]!;

      const hasMutation =
        params.subject !== undefined ||
        params.description !== undefined ||
        params.activeForm !== undefined ||
        params.status !== undefined ||
        params.owner !== undefined ||
        params.metadata !== undefined ||
        (params.addBlockedBy && params.addBlockedBy.length > 0) ||
        (params.removeBlockedBy && params.removeBlockedBy.length > 0);
      if (!hasMutation) {
        return errorResult(
          state,
          "update requires at least one mutable field: subject, description, activeForm, status, owner, metadata, addBlockedBy, or removeBlockedBy",
        );
      }
      if (params.subject !== undefined && !params.subject.trim())
        return errorResult(state, "subject cannot be empty");

      let newStatus = current.status;
      if (params.status !== undefined) {
        if (!isTodoTransitionValid(current.status, params.status)) {
          return errorResult(
            state,
            `illegal transition ${current.status} → ${params.status}`,
          );
        }
        newStatus = params.status;
      }

      let newBlockedBy = current.blockedBy ? [...current.blockedBy] : [];
      if (params.removeBlockedBy?.length) {
        const toRemove = new Set(params.removeBlockedBy);
        newBlockedBy = newBlockedBy.filter((dep) => !toRemove.has(dep));
      }
      if (params.addBlockedBy?.length) {
        for (const dep of params.addBlockedBy) {
          if (!Number.isSafeInteger(dep) || dep < 1)
            return errorResult(
              state,
              `addBlockedBy: invalid task id ${String(dep)}`,
            );
          if (dep === current.id)
            return errorResult(state, `cannot block #${current.id} on itself`);
          const depTask = state.tasks.find((task) => task.id === dep);
          if (!depTask)
            return errorResult(state, `addBlockedBy: #${dep} not found`);
          if (depTask.status === "deleted")
            return errorResult(state, `addBlockedBy: #${dep} is deleted`);
          if (!newBlockedBy.includes(dep)) newBlockedBy.push(dep);
        }
        if (detectTodoCycle(state.tasks, current.id, newBlockedBy)) {
          return errorResult(
            state,
            "addBlockedBy would create a cycle in the blockedBy graph",
          );
        }
      }

      let newMetadata = current.metadata;
      if (params.metadata !== undefined) {
        const merged: Record<string, unknown> = { ...(current.metadata ?? {}) };
        for (const [key, value] of Object.entries(params.metadata)) {
          if (value === null) delete merged[key];
          else merged[key] = value;
        }
        newMetadata = Object.keys(merged).length ? merged : undefined;
      }

      const updated: TodoTask = { ...current, status: newStatus };
      if (params.subject !== undefined) updated.subject = params.subject;
      if (params.description !== undefined) {
        if (params.description) updated.description = params.description;
        else delete updated.description;
      }
      if (params.activeForm !== undefined) {
        if (params.activeForm) updated.activeForm = params.activeForm;
        else delete updated.activeForm;
      }
      if (params.owner !== undefined) {
        if (params.owner) updated.owner = params.owner;
        else delete updated.owner;
      }
      if (newBlockedBy.length) updated.blockedBy = newBlockedBy;
      else delete updated.blockedBy;
      if (newMetadata === undefined) delete updated.metadata;
      else updated.metadata = newMetadata;

      const newTasks = [...state.tasks];
      newTasks[idx] = updated;
      return {
        state: { tasks: newTasks, nextId: state.nextId },
        op: {
          kind: "update",
          id: updated.id,
          fromStatus: current.status,
          toStatus: newStatus,
          changed: taskChanged(current, updated),
        },
      };
    }

    case "list": {
      return {
        state,
        op: {
          kind: "list",
          includeDeleted: params.includeDeleted === true,
          ...(params.status !== undefined
            ? { statusFilter: params.status }
            : {}),
        },
      };
    }

    case "get": {
      if (params.id === undefined)
        return errorResult(state, "id required for get");
      if (!Number.isSafeInteger(params.id) || params.id < 1)
        return errorResult(state, `invalid task id: ${String(params.id)}`);
      const task = state.tasks.find((item) => item.id === params.id);
      if (!task) return errorResult(state, `#${params.id} not found`);
      return { state, op: { kind: "get", task } };
    }

    case "delete": {
      if (params.id === undefined)
        return errorResult(state, "id required for delete");
      if (!Number.isSafeInteger(params.id) || params.id < 1)
        return errorResult(state, `invalid task id: ${String(params.id)}`);
      const idx = state.tasks.findIndex((task) => task.id === params.id);
      if (idx === -1) return errorResult(state, `#${params.id} not found`);
      const current = state.tasks[idx]!;
      if (current.status === "deleted")
        return errorResult(state, `#${current.id} is already deleted`);
      const updated: TodoTask = { ...current, status: "deleted" };
      const newTasks = [...state.tasks];
      newTasks[idx] = updated;
      return {
        state: { tasks: newTasks, nextId: state.nextId },
        op: { kind: "delete", id: updated.id, subject: updated.subject },
      };
    }

    case "clear": {
      return {
        state: { tasks: [], nextId: 1 },
        op: { kind: "clear", count: state.tasks.length },
      };
    }
  }
}
