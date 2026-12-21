import type { WorkspaceChat } from "./types";
import { chatKey } from "./chat-completion";

export function compareChatsByActivity(a: WorkspaceChat, b: WorkspaceChat) {
  return (
    (b.updatedAt ?? b.createdAt ?? "").localeCompare(
      a.updatedAt ?? a.createdAt ?? "",
    ) ||
    (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
    chatKey(a.workspaceId, a.id).localeCompare(chatKey(b.workspaceId, b.id))
  );
}
