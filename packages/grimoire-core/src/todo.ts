import { z } from "zod";

export const TODO_TOOL_NAME = "todo";
export const TODO_STATE_ENTRY_TYPE = "grimoire-todo-state";
export const LEGACY_TODO_STATE_ENTRY_TYPE = "rpiv-todo-state";

export const todoStatusSchema = z.enum([
  "pending",
  "in_progress",
  "completed",
  "deleted",
]);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

export const todoActionSchema = z.enum([
  "create",
  "update",
  "list",
  "get",
  "delete",
  "clear",
]);
export type TodoAction = z.infer<typeof todoActionSchema>;

export const todoTaskSchema = z.object({
  id: z.number().int().positive(),
  subject: z.string(),
  description: z.string().optional(),
  activeForm: z.string().optional(),
  status: todoStatusSchema,
  blockedBy: z.array(z.number().int().positive()).optional(),
  owner: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type TodoTask = z.infer<typeof todoTaskSchema>;

export const todoStateSchema = z.object({
  tasks: z.array(todoTaskSchema),
  nextId: z.number().int().min(1),
});
export type TodoState = z.infer<typeof todoStateSchema>;

export const todoDetailsSchema = z.object({
  action: todoActionSchema,
  params: z.record(z.string(), z.unknown()),
  tasks: z.array(todoTaskSchema),
  nextId: z.number().int().min(1),
  error: z.string().optional(),
});
export type TodoDetails = z.infer<typeof todoDetailsSchema>;

export const threadTodosResponseSchema = todoStateSchema;
export type ThreadTodosResponse = z.infer<typeof threadTodosResponseSchema>;

const nestedCallsSchema = z.object({ calls: z.array(z.unknown()) });
const nestedTodoMutationSchema = z.object({
  name: z.literal(TODO_TOOL_NAME),
  status: z.literal("ok"),
  arguments: z.object({
    action: z.enum(["create", "update", "delete", "clear"]),
  }),
});

// Pi's native nested call records may precede their frontend adapter types.
export function hasNestedTodoMutation(nestedCalls: unknown): boolean {
  const parsed = nestedCallsSchema.safeParse(nestedCalls);
  return (
    parsed.success &&
    parsed.data.calls.some(
      (call) => nestedTodoMutationSchema.safeParse(call).success,
    )
  );
}

export const EMPTY_TODO_STATE: TodoState = { tasks: [], nextId: 1 };

export function selectVisibleTodos(state: TodoState): TodoTask[] {
  return state.tasks.filter((task) => task.status !== "deleted");
}

export function selectTodoCounts(state: TodoState) {
  const visible = selectVisibleTodos(state);
  let pending = 0;
  let inProgress = 0;
  let completed = 0;
  for (const task of visible) {
    if (task.status === "pending") pending++;
    else if (task.status === "in_progress") inProgress++;
    else if (task.status === "completed") completed++;
  }
  return {
    total: visible.length,
    pending,
    inProgress,
    completed,
  };
}

export function selectUnresolvedBlockers(
  task: TodoTask,
  tasks: readonly TodoTask[],
): number[] {
  if (!task.blockedBy?.length) return [];
  const byId = new Map(tasks.map((item) => [item.id, item]));
  return task.blockedBy.filter((depId) => {
    const dep = byId.get(depId);
    return (
      dep !== undefined &&
      dep.status !== "completed" &&
      dep.status !== "deleted"
    );
  });
}

export function deriveTodoBlocks(
  tasks: readonly TodoTask[],
): Map<number, number[]> {
  const blocks = new Map<number, number[]>();
  for (const task of tasks) {
    for (const dep of task.blockedBy ?? []) {
      const list = blocks.get(dep) ?? [];
      list.push(task.id);
      blocks.set(dep, list);
    }
  }
  return blocks;
}

export function todosFromMessages(
  messages: readonly { role?: string; toolName?: string; details?: unknown }[],
): TodoState | undefined {
  let latest: TodoState | undefined;
  for (const message of messages) {
    if (message.role !== "toolResult" || message.toolName !== TODO_TOOL_NAME)
      continue;
    const parsed = todoDetailsSchema.safeParse(message.details);
    if (!parsed.success || parsed.data.error !== undefined) continue;
    latest = {
      tasks: parsed.data.tasks.map((task) => ({ ...task })),
      nextId: parsed.data.nextId,
    };
  }
  return latest;
}
