import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { Conversation } from "@grimoire/core";
import { demoModel } from "../demo/demo.js";
import { toPiMessages } from "../providers/agent.js";
import type { SessionMetadataStore } from "./metadata-store.js";

/** Import a legacy browser conversation as a native Pi session exactly once. */
export function importConversationSession(options: {
  conversation: Conversation;
  workspace: string;
  agentDir: string;
  metadata: SessionMetadataStore;
}): string {
  const { conversation, workspace, agentDir, metadata } = options;
  const imported = metadata.importedId(conversation.id);
  if (imported !== undefined) return imported;
  const manager = SessionManager.create(
    workspace,
    `${agentDir}/sessions/--${workspace.replace(/^\//, "").replace(/[\\/:]/g, "-")}--`,
  );
  for (const message of toPiMessages(conversation.messages, demoModel)) {
    if (
      message.role === "user" ||
      message.role === "assistant" ||
      message.role === "toolResult"
    )
      manager.appendMessage(message);
  }
  manager.appendSessionInfo(conversation.title || "Imported chat");
  const id = manager.getSessionId();
  metadata.recordImport(conversation.id, id);
  return id;
}
