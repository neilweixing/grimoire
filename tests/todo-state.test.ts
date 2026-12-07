import { describe, expect, it } from "vitest";
import {
  EMPTY_TODO_STATE,
  LEGACY_TODO_STATE_ENTRY_TYPE,
  TODO_STATE_ENTRY_TYPE,
  TODO_TOOL_NAME,
  selectTodoCounts,
  selectUnresolvedBlockers,
  selectVisibleTodos,
  todosFromMessages,
} from "../packages/grimoire-core/src/index";
import {
  prepareTodoArguments,
  sanitizeTodoText,
} from "../apps/grimoire-agent/src/todo/normalize";
import { replayTodosFromBranch } from "../apps/grimoire-agent/src/todo/replay";
import { buildTodoToolResult } from "../apps/grimoire-agent/src/todo/response";
import {
  applyTodoMutation,
  changesTodoState,
} from "../apps/grimoire-agent/src/todo/state";

describe("todo state reducer, normalization, and replay", () => {
  it("creates single and batch tasks atomically and detects dependency cycles", () => {
    const batch = applyTodoMutation(EMPTY_TODO_STATE, "create", {
      tasks: [
        { subject: "Inspect codebase" },
        { subject: "Implement feature", description: "Write core logic" },
      ],
    });
    expect(batch.op).toEqual({ kind: "create", taskIds: [1, 2] });
    expect(batch.state.nextId).toBe(3);

    const invalidBatch = applyTodoMutation(batch.state, "create", {
      tasks: [{ subject: "First" }, { subject: "Second", blockedBy: [3] }],
    });
    expect(invalidBatch.op.kind).toBe("error");
    expect(invalidBatch.state).toBe(batch.state);

    const mixedTopLevel = applyTodoMutation(batch.state, "create", {
      tasks: [{ subject: "First" }],
      description: "invalid top-level",
    });
    expect(mixedTopLevel.op.kind).toBe("error");

    const dependent = applyTodoMutation(batch.state, "create", {
      subject: "Run tests",
      blockedBy: [1, 2],
    });
    expect(dependent.op).toEqual({ kind: "create", taskIds: [3] });

    const selfBlock = applyTodoMutation(dependent.state, "update", {
      id: 1,
      addBlockedBy: [1],
    });
    expect(selfBlock.op.kind).toBe("error");

    const cyclic = applyTodoMutation(dependent.state, "update", {
      id: 1,
      addBlockedBy: [3],
    });
    expect(cyclic.op).toEqual({
      kind: "error",
      message: "addBlockedBy would create a cycle in the blockedBy graph",
    });

    const swapped = applyTodoMutation(dependent.state, "update", {
      id: 3,
      removeBlockedBy: [1],
      addBlockedBy: [2],
    });
    expect(swapped.op).toMatchObject({ kind: "update", changed: true });
    expect(swapped.state.tasks[2]!.blockedBy).toEqual([2]);
    // Updating with empty activeForm clears the field cleanly.
    const clearedActive = applyTodoMutation(
      applyTodoMutation(dependent.state, "update", {
        id: 1,
        status: "in_progress",
        activeForm: "inspecting",
      }).state,
      "update",
      { id: 1, activeForm: "" },
    );
    expect(clearedActive.state.tasks[0]!.activeForm).toBeUndefined();
  });

  it("enforces 4-state transitions, no-op updates, metadata merges, and selectors", () => {
    let state = applyTodoMutation(EMPTY_TODO_STATE, "create", {
      subject: "Build parser",
    }).state;
    state = applyTodoMutation(state, "create", {
      subject: "Write docs",
      blockedBy: [1],
    }).state;

    expect(selectUnresolvedBlockers(state.tasks[1]!, state.tasks)).toEqual([1]);

    const started = applyTodoMutation(state, "update", {
      id: 1,
      status: "in_progress",
      activeForm: "building parser",
      metadata: { stage: "dev", keep: true },
    });
    expect(started.op).toEqual({
      kind: "update",
      id: 1,
      fromStatus: "pending",
      toStatus: "in_progress",
      changed: true,
    });
    expect(changesTodoState(started.op)).toBe(true);

    const noop = applyTodoMutation(started.state, "update", {
      id: 1,
      status: "in_progress",
    });
    expect(noop.op).toEqual({
      kind: "update",
      id: 1,
      fromStatus: "in_progress",
      toStatus: "in_progress",
      changed: false,
    });
    expect(changesTodoState(noop.op)).toBe(false);
    expect(
      buildTodoToolResult(
        "update",
        { id: 1, status: "in_progress" },
        noop.state,
        noop.op,
      ).content[0]!.text,
    ).toContain("No change");

    const completed = applyTodoMutation(started.state, "update", {
      id: 1,
      status: "completed",
      metadata: { stage: null },
    });
    expect(completed.state.tasks[0]!.metadata).toEqual({ keep: true });
    expect(
      selectUnresolvedBlockers(
        completed.state.tasks[1]!,
        completed.state.tasks,
      ),
    ).toEqual([]);

    const illegalRevert = applyTodoMutation(completed.state, "update", {
      id: 1,
      status: "in_progress",
    });
    expect(illegalRevert.op.kind).toBe("error");

    const deleted = applyTodoMutation(completed.state, "delete", { id: 1 });
    expect(deleted.state.tasks[0]!.status).toBe("deleted");
    expect(selectVisibleTodos(deleted.state).map((t) => t.id)).toEqual([2]);
    expect(selectTodoCounts(deleted.state)).toEqual({
      total: 1,
      pending: 1,
      inProgress: 0,
      completed: 0,
    });
  });

  it("normalizes double-encoded tasks[] and sanitizes terminal control characters", () => {
    const normalized = prepareTodoArguments<{ tasks: unknown[] }>({
      action: "create",
      tasks: JSON.stringify([
        JSON.stringify({ subject: "One" }),
        { subject: "Two" },
      ]),
    });
    expect(normalized.tasks).toEqual([{ subject: "One" }, { subject: "Two" }]);

    expect(sanitizeTodoText("\u001b[31mFix\u001b[0m\tbug\nnow\u202e")).toBe(
      "Fix bug now",
    );
  });

  it("replays latest valid snapshots from custom entries and toolResult messages", () => {
    const first = applyTodoMutation(EMPTY_TODO_STATE, "create", {
      subject: "Task one",
    });
    const firstResult = buildTodoToolResult(
      "create",
      { subject: "Task one" },
      first.state,
      first.op,
    );

    const second = applyTodoMutation(first.state, "update", {
      id: 1,
      status: "completed",
    });
    const secondResult = buildTodoToolResult(
      "update",
      { id: 1, status: "completed" },
      second.state,
      second.op,
    );

    const err = applyTodoMutation(second.state, "update", {
      id: 999,
      status: "completed",
    });
    const errResult = buildTodoToolResult(
      "update",
      { id: 999, status: "completed" },
      err.state,
      err.op,
    );

    const replayed = replayTodosFromBranch([
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: TODO_TOOL_NAME,
          details: firstResult.details,
        },
      },
      {
        type: "custom",
        customType: TODO_STATE_ENTRY_TYPE,
        data: secondResult.details,
      },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: TODO_TOOL_NAME,
          details: errResult.details,
        },
      },
    ]);
    expect(replayed.tasks).toEqual([
      { id: 1, subject: "Task one", status: "completed" },
    ]);

    const legacyReplayed = replayTodosFromBranch([
      {
        type: "custom",
        customType: LEGACY_TODO_STATE_ENTRY_TYPE,
        data: firstResult.details,
      },
    ]);
    expect(legacyReplayed.tasks[0]!.subject).toBe("Task one");

    const cleared = applyTodoMutation(second.state, "clear", {});
    const clearedResult = buildTodoToolResult(
      "clear",
      {},
      cleared.state,
      cleared.op,
    );
    expect(
      todosFromMessages([
        {
          role: "toolResult",
          toolName: TODO_TOOL_NAME,
          details: firstResult.details,
        },
        {
          role: "toolResult",
          toolName: TODO_TOOL_NAME,
          details: clearedResult.details,
        },
      ]),
    ).toEqual({ tasks: [], nextId: 1 });
  });
});
