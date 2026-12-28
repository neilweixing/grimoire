import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { ChatRowAction } from "./chat-row-action";
import { ChatContextMenu, useChatContextMenu } from "./chat-context-menu";
import { compareChatsByActivity } from "./chat-order";
import type { Workspace, WorkspaceChat } from "./types";

export function ProjectChatList({
  workspace,
  chats,
  currentChatId,
  onOpenChat,
  onRenameChat,
  onDeleteChat,
}: {
  workspace: Workspace;
  chats: WorkspaceChat[];
  currentChatId?: string;
  onOpenChat: (workspaceId: string, threadId: string) => void;
  onRenameChat?: (chat: WorkspaceChat) => void;
  onDeleteChat: (chat: WorkspaceChat) => void;
}) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const contextMenu = useChatContextMenu();
  const listId = useId();
  const ordered = [...chats].sort(compareChatsByActivity);
  const visible = showAll ? ordered : ordered.slice(0, 5);
  return (
    <>
      <ul
        id={listId}
        className="project-thread-list list-none mt-[2px] mr-0 mb-[5px] ml-0 pt-[2px] pr-0 pb-[2px] pl-0"
        aria-label={`${workspace.name} ${t("chats")}`}
      >
        {visible.map((chat) => (
          <li
            key={chat.id}
            className="project-thread-row group/chat-row flex items-center rounded-[8px] text-ink hover:bg-nav-hover focus-within:bg-nav-hover [&:has(.project-thread.selected)]:bg-chat-selected"
            onContextMenu={(event) => contextMenu.open(event, chat)}
          >
            <button
              type="button"
              className={`project-thread flex items-center gap-[7px] flex-1 min-w-0 pt-[6px] pr-[9px] pb-[6px] pl-[48px] rounded-[8px] bg-transparent text-inherit text-left text-[length:var(--font-size-sidebar)] leading-[20px] aria-[current=page]:font-semibold [&_>_span]:overflow-hidden [&_>_span]:text-ellipsis [&_>_span]:whitespace-nowrap ${chat.id === currentChatId ? "selected" : ""}`}
              title={chat.title || t("newChat")}
              aria-current={chat.id === currentChatId ? "page" : undefined}
              onClick={() => onOpenChat(workspace.id, chat.id)}
            >
              <span>{chat.title || t("newChat")}</span>
            </button>
            <ChatRowAction
              compact
              running={chat.running}
              completed={chat.completed}
            />
          </li>
        ))}
        {chats.length === 0 && (
          <li className="project-empty text-muted text-[12px] py-[7px] pr-[9px] pl-[48px]">
            {t("noProjectChats")}
          </li>
        )}
      </ul>
      {chats.length > 5 && (
        <button
          type="button"
          aria-expanded={showAll}
          aria-controls={listId}
          className="flex items-center gap-[6px] w-full min-w-0 py-[6px] pr-[9px] pl-[48px] rounded-[8px] bg-transparent text-muted text-left text-[13px] leading-[20px] hover:bg-nav-hover hover:text-text focus-visible:bg-nav-hover"
          onClick={() => setShowAll((value) => !value)}
        >
          {t(showAll ? "showFewerProjectChats" : "showAllProjectChats")}
          <ChevronDown
            size={13}
            className={`shrink-0 ${showAll ? "rotate-180" : ""}`}
          />
        </button>
      )}
      <ChatContextMenu
        menu={contextMenu.menu}
        onClose={contextMenu.close}
        onRename={onRenameChat}
        onDelete={onDeleteChat}
      />
    </>
  );
}
