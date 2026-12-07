import { existsSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { EMPTY_TODO_STATE, type TodoState } from "@grimoire/core";
import { replayTodosFromBranch } from "./replay.js";

function cloneTodoState(state: TodoState): TodoState {
  return {
    tasks: state.tasks.map((task) => ({ ...task })),
    nextId: state.nextId,
  };
}

/** Instance-scoped per-session todo state store (never module-global). */
export class TodoStore {
  private readonly sessions = new Map<string, TodoState>();

  get(sessionId: string): TodoState {
    const existing = this.sessions.get(sessionId);
    return existing
      ? cloneTodoState(existing)
      : cloneTodoState(EMPTY_TODO_STATE);
  }

  getIfPresent(sessionId: string): TodoState | undefined {
    const existing = this.sessions.get(sessionId);
    return existing ? cloneTodoState(existing) : undefined;
  }

  set(sessionId: string, state: TodoState): void {
    this.sessions.set(sessionId, cloneTodoState(state));
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  readFromSessionFile(sessionFile: string): TodoState {
    if (!existsSync(sessionFile)) return cloneTodoState(EMPTY_TODO_STATE);
    const manager = SessionManager.open(sessionFile);
    return replayTodosFromBranch(manager.getBranch());
  }
}
