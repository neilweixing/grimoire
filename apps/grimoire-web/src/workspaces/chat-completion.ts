import type { WorkspaceChat } from "./types";

export function chatKey(workspaceId: string, chatId: string): string {
  return `${workspaceId}:${chatId}`;
}

export function reconcileCompletedChats({
  previousRunning,
  previousCompleted,
  chats,
  activeChatKey,
  viewingChat,
}: {
  previousRunning: ReadonlyMap<string, boolean>;
  previousCompleted: ReadonlySet<string>;
  chats: readonly WorkspaceChat[];
  activeChatKey?: string;
  viewingChat: boolean;
}): {
  nextRunning: Map<string, boolean>;
  nextCompleted: Set<string>;
  changed: boolean;
} {
  const nextRunning = new Map(previousRunning);
  const nextCompleted = new Set(previousCompleted);
  let changed = false;

  if (viewingChat && activeChatKey && nextCompleted.delete(activeChatKey)) {
    changed = true;
  }

  for (const chat of chats) {
    if (typeof chat.running !== "boolean") continue;
    const key = chatKey(chat.workspaceId, chat.id);
    const wasRunning = previousRunning.get(key) === true;
    const isRunning = chat.running;
    const isBeingViewed = viewingChat && activeChatKey === key;

    if (isRunning) {
      if (nextCompleted.delete(key)) changed = true;
    } else if (wasRunning) {
      if (isBeingViewed) {
        if (nextCompleted.delete(key)) changed = true;
      } else if (!nextCompleted.has(key)) {
        nextCompleted.add(key);
        changed = true;
      }
    } else if (isBeingViewed && nextCompleted.delete(key)) {
      changed = true;
    }

    nextRunning.set(key, isRunning);
  }

  return { nextRunning, nextCompleted, changed };
}

export function clearWorkspaceChatTracking(
  running: Map<string, boolean>,
  completed: ReadonlySet<string>,
  workspaceId: string,
): { nextCompleted: Set<string>; changed: boolean } {
  const prefix = `${workspaceId}:`;
  for (const key of running.keys()) {
    if (key.startsWith(prefix)) running.delete(key);
  }
  const nextCompleted = new Set(completed);
  let changed = false;
  for (const key of completed) {
    if (key.startsWith(prefix)) {
      nextCompleted.delete(key);
      changed = true;
    }
  }
  return { nextCompleted, changed };
}
