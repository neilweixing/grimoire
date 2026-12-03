import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronRight, Folder, FolderOpen, SquarePen } from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { ProjectChatList } from "./project-chat-list";
import type { Workspace, WorkspaceChat } from "./types";

export function ProjectNavigation({
  workspaces,
  chats,
  currentWorkspaceId,
  currentChatId,
  loadFailed = false,
  onExpand,
  onOpenChat,
  onNewChat,
  onDeleteChat,
  onAddProject,
}: {
  workspaces: Workspace[];
  chats: WorkspaceChat[];
  currentWorkspaceId?: string;
  currentChatId?: string;
  loadFailed?: boolean;
  onExpand: () => void;
  onOpenChat: (workspaceId: string, threadId: string) => void;
  onNewChat: (workspaceId: string) => void;
  onDeleteChat: (chat: WorkspaceChat) => void;
  onAddProject?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const focusOnOpen = useRef(false);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string[]>(
    currentWorkspaceId ? [currentWorkspaceId] : [],
  );
  const clearTimers = () => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
  };
  const show = (focus = false) => {
    clearTimers();
    if (open) {
      if (focus) popup.current?.querySelector<HTMLElement>("button")?.focus();
      return;
    }
    focusOnOpen.current = focus;
    setOpen(true);
  };
  const dismiss = (restoreFocus = false) => {
    clearTimers();
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  };
  const leave = () => {
    clearTimers();
    closeTimer.current = setTimeout(() => {
      setOpen(false);
    }, 300);
  };
  useEffect(() => () => clearTimers(), []);
  useLayoutEffect(() => {
    if (!open || !popup.current || !trigger.current) return;
    const element = popup.current;
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const left = rect.right;
      const railRight =
        trigger.current!.closest(".sidebar-rail")?.getBoundingClientRect()
          .right ?? left;
      const bridgeWidth = Math.max(5, railRight + 5 - left);
      const top = document.documentElement.dataset.desktop === "macos" ? 56 : 8;
      Object.assign(element.style, {
        left: `${left}px`,
        top: `${top}px`,
        paddingLeft: `${bridgeWidth}px`,
        width: `${Math.min(280 + bridgeWidth, window.innerWidth - left - 12)}px`,
        height: `${window.innerHeight - top - 8}px`,
      });
    };
    element.showPopover();
    place();
    if (focusOnOpen.current) {
      element
        .querySelector<HTMLElement>("button")
        ?.focus({ preventScroll: true });
      focusOnOpen.current = false;
    }
    window.addEventListener("resize", place);
    return () => {
      if (element.isConnected) element.hidePopover();
      window.removeEventListener("resize", place);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const keyboard = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return show(true);
      const items = [
        ...popup.current!.querySelectorAll<HTMLButtonElement>("button"),
      ];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        index < 0
          ? event.key === "ArrowDown"
            ? 0
            : items.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
            items.length;
      items[next]?.focus();
    }
  };
  return (
    <div
      ref={root}
      className="shrink-0"
      onKeyDown={keyboard}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        )
          dismiss();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="icon-button inline-flex items-center justify-center shrink-0 w-[40px] h-[40px] rounded-[9px] bg-transparent text-accent hover:bg-accent-soft aria-expanded:bg-accent-soft"
        aria-label={t("projects")}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        onPointerEnter={(event) => {
          clearTimers();
          if (event.pointerType !== "touch" && !open)
            openTimer.current = setTimeout(() => show(), 200);
        }}
        onPointerLeave={leave}
        onClick={onExpand}
      >
        <Folder size={19} />
      </button>
      {open && (
        <div
          id={id}
          ref={popup}
          popover="manual"
          role="dialog"
          aria-labelledby={`${id}-heading`}
          className="fixed [inset:auto] m-0 border-0 bg-transparent p-0 overflow-visible text-ink [&:popover-open]:flex [&::backdrop]:bg-transparent"
          onPointerEnter={clearTimers}
          onPointerLeave={leave}
        >
          <div className="flex min-h-0 min-w-0 w-full flex-col rounded-[var(--menu-radius)] border border-solid border-border bg-canvas p-[8px] [box-shadow:var(--menu-shadow)]">
            <h2
              id={`${id}-heading`}
              className="m-0 shrink-0 px-[8px] py-[8px] mb-[4px] text-text text-[13px] leading-[20px] font-medium"
            >
              {t("projects")}
            </h2>
            {loadFailed && (
              <p
                role="status"
                className="m-0 px-[8px] pb-[8px] text-text text-[12px] leading-[18px]"
              >
                {t("projectChatsLoadFailed")}
              </p>
            )}
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              {workspaces.map((workspace) => (
                <div key={workspace.id}>
                  <div
                    className={`flex items-center rounded-[8px] ${workspace.id === currentWorkspaceId ? "bg-nav-selected" : "bg-canvas hover:bg-accent-soft focus-within:bg-accent-soft"}`}
                  >
                    <button
                      type="button"
                      className="flex flex-1 min-w-0 items-center gap-[6px] bg-transparent px-[8px] py-[8px] text-left text-ink text-[13px] leading-[20px] aria-[current=page]:font-semibold"
                      title={workspace.path}
                      aria-current={
                        workspace.id === currentWorkspaceId ? "page" : undefined
                      }
                      aria-expanded={expanded.includes(workspace.id)}
                      aria-controls={`${id}-project-${workspace.id}`}
                      onClick={() =>
                        setExpanded((previous) =>
                          previous.includes(workspace.id)
                            ? previous.filter((entry) => entry !== workspace.id)
                            : [...previous, workspace.id],
                        )
                      }
                    >
                      <ChevronRight
                        size={12}
                        className={`shrink-0 text-muted ${expanded.includes(workspace.id) ? "rotate-90" : ""}`}
                      />
                      {expanded.includes(workspace.id) ? (
                        <FolderOpen
                          size={16}
                          className="shrink-0 text-accent"
                        />
                      ) : (
                        <Folder size={16} className="shrink-0 text-accent" />
                      )}
                      <span className="truncate">{workspace.name}</span>
                    </button>
                    <button
                      type="button"
                      className="flex shrink-0 items-center justify-center w-[32px] h-[32px] bg-transparent rounded-[8px] text-muted hover:text-ink"
                      aria-label={`${t("newChat")}: ${workspace.name}`}
                      title={t("newChat")}
                      onClick={() => {
                        dismiss();
                        onNewChat(workspace.id);
                      }}
                    >
                      <SquarePen size={16} />
                    </button>
                  </div>
                  {expanded.includes(workspace.id) && (
                    <div id={`${id}-project-${workspace.id}`}>
                      <ProjectChatList
                        workspace={workspace}
                        chats={chats.filter(
                          (chat) => chat.workspaceId === workspace.id,
                        )}
                        currentChatId={
                          workspace.id === currentWorkspaceId
                            ? currentChatId
                            : undefined
                        }
                        onOpenChat={(workspaceId, threadId) => {
                          dismiss();
                          onOpenChat(workspaceId, threadId);
                        }}
                        onDeleteChat={(chat) => {
                          dismiss();
                          onDeleteChat(chat);
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
              {!workspaces.length && onAddProject && (
                <button
                  type="button"
                  className="w-full rounded-[8px] bg-transparent px-[12px] py-[8px] text-left text-ink text-[13px] leading-[20px] aria-[current=page]:font-semibold hover:bg-accent-soft"
                  onClick={() => {
                    dismiss();
                    onAddProject();
                  }}
                >
                  {t("addProject")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
