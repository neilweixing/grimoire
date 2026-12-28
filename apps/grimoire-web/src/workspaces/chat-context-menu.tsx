import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { Copy, Pencil, Trash2, X } from "lucide-react";
import { writeClipboardText } from "../desktop/clipboard";
import { useI18n } from "../i18n/i18n";
import { menuItemClassName, menuSurfaceBaseClassName } from "../shared/ui/menu";
import type { WorkspaceChat } from "./types";

export type ChatContextMenuState = {
  chat: WorkspaceChat;
  left: number;
  top: number;
  anchor: HTMLElement | null;
};

const MENU_WIDTH = 196;
const MENU_HEIGHT = 132;
const VIEWPORT_MARGIN = 8;

const focusTargetFor = (menu: ChatContextMenuState) =>
  menu.anchor?.querySelector<HTMLElement>("button") ?? menu.anchor;

export function useChatContextMenu() {
  const [menu, setMenu] = useState<ChatContextMenuState>();
  const open = useCallback(
    (event: MouseEvent<HTMLElement>, chat: WorkspaceChat) => {
      if (!chat.id) return;
      event.preventDefault();
      const anchor = event.currentTarget;
      setMenu({
        chat,
        left: Math.max(
          VIEWPORT_MARGIN,
          Math.min(
            event.clientX,
            window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN,
          ),
        ),
        top: Math.max(
          VIEWPORT_MARGIN,
          Math.min(
            event.clientY,
            window.innerHeight - MENU_HEIGHT - VIEWPORT_MARGIN,
          ),
        ),
        anchor,
      });
    },
    [],
  );
  const close = useCallback(() => setMenu(undefined), []);
  return { menu, open, close };
}

export function ChatContextMenu({
  menu,
  onClose,
  onRename,
  onDelete,
}: {
  menu: ChatContextMenuState | undefined;
  onClose: () => void;
  onRename?: (chat: WorkspaceChat) => void;
  onDelete?: (chat: WorkspaceChat) => void;
}) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const activeMenuRef = useRef(menu);
  const [error, setError] = useState("");
  const [prevMenu, setPrevMenu] = useState(menu);
  if (menu !== prevMenu) {
    setPrevMenu(menu);
    if (error) setError("");
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    activeMenuRef.current = menu;
    if (!menu) return;
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const dismissOutside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panel.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        focusTargetFor(menu)?.focus({ preventScroll: true });
      }
    };
    const onScrollOrResize = () => onCloseRef.current();
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("contextmenu", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      activeMenuRef.current = undefined;
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("contextmenu", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [menu]);

  if (!menu) return null;
  const currentMenu = menu;
  const label = currentMenu.chat.title || t("newChat");
  const portalTarget =
    currentMenu.anchor?.closest(":popover-open") ?? document.body;
  return createPortal(
    <div
      ref={panel}
      className={`chat-context-menu fixed z-[100] w-[196px] ${menuSurfaceBaseClassName}`}
      style={{ left: currentMenu.left, top: currentMenu.top }}
      role="menu"
      aria-label={`${t("chatActions")}: ${label}`}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          onCloseRef.current();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Tab") {
          onCloseRef.current();
          return;
        }
        if (
          event.key === "ArrowDown" ||
          event.key === "ArrowUp" ||
          event.key === "Home" ||
          event.key === "End"
        ) {
          const items = [
            ...(panel.current?.querySelectorAll<HTMLButtonElement>(
              '[role="menuitem"]:not([disabled])',
            ) ?? []),
          ];
          if (!items.length) return;
          event.preventDefault();
          const current = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : event.key === "ArrowDown"
                  ? (current + 1) % items.length
                  : (current - 1 + items.length) % items.length;
          items[next]?.focus({ preventScroll: true });
        }
      }}
    >
      {onRename && (
        <button
          type="button"
          role="menuitem"
          className={`${menuItemClassName} hover:bg-accent-soft focus-visible:bg-accent-soft`}
          onClick={() => {
            const target = currentMenu.chat;
            onCloseRef.current();
            onRename(target);
          }}
        >
          <Pencil size={14} />
          <span>{t("renameChat")}</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className={`${menuItemClassName} hover:bg-accent-soft focus-visible:bg-accent-soft`}
        onClick={() => {
          void writeClipboardText(currentMenu.chat.id)
            .then(() => {
              if (activeMenuRef.current !== currentMenu) return;
              onCloseRef.current();
              focusTargetFor(currentMenu)?.focus({ preventScroll: true });
            })
            .catch(() => {
              if (activeMenuRef.current !== currentMenu) return;
              setError(t("copySessionIdFailed"));
            });
        }}
      >
        <Copy size={14} />
        <span>{t("copySessionId")}</span>
      </button>
      {onDelete && (
        <>
          <div className="h-[1px] shrink-0 mt-[4px] mr-[8px] mb-[4px] ml-[8px] bg-border" />
          <button
            type="button"
            role="menuitem"
            className={`${menuItemClassName} danger-menu-item [color:var(--theme-danger,_#a34e3a)] hover:bg-accent-soft focus-visible:bg-accent-soft`}
            onClick={() => {
              const target = currentMenu.chat;
              onCloseRef.current();
              onDelete(target);
            }}
          >
            <Trash2 size={14} />
            <span>{t("deleteChat")}</span>
          </button>
        </>
      )}
      {error && (
        <p
          className="error-text m-[6px] text-[12px] leading-[18px] text-[var(--theme-danger,_#a05f45)]"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>,
    portalTarget,
  );
}

export function RenameChatDialog({
  chat,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  chat: WorkspaceChat | undefined;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (title: string) => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(chat?.title ?? "");
  const [prevChat, setPrevChat] = useState(chat);
  if (chat !== prevChat) {
    setPrevChat(chat);
    setTitle(chat?.title ?? "");
  }

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (chat && !element.open) {
      element.showModal();
      input.current?.focus();
      input.current?.select();
    } else if (!chat && element.open) {
      element.close();
    }
  }, [chat]);

  const trimmed = title.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!chat || pending || !trimmed) return;
    onConfirm(trimmed);
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="rename-chat-title"
      className="rename-chat-dialog w-[440px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] p-0 overflow-y-auto border border-[var(--border)] rounded-[16px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)]"
      onCancel={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }
        onCancel();
      }}
      onClose={() => {
        if (!pending) onCancel();
      }}
      onClick={(event) => {
        if (!pending && event.target === dialog.current) onCancel();
      }}
    >
      <div className="p-6">
        <header className="flex items-center justify-between gap-3">
          <h2
            id="rename-chat-title"
            className="m-0 text-[20px] leading-7 font-semibold text-ink"
          >
            {t("renameChat")}
          </h2>
          <button
            type="button"
            disabled={pending}
            className="icon-button inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink disabled:opacity-50"
            aria-label={t("close")}
            onClick={onCancel}
          >
            <X size={18} />
          </button>
        </header>
        <form onSubmit={submit} className="mt-4">
          <input
            ref={input}
            type="text"
            aria-label={t("chatTitle")}
            className="w-full min-h-[36px] px-3 py-2 rounded-[8px] border border-[var(--border)] bg-canvas text-[14px] leading-5 text-ink placeholder:text-muted outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--theme-focus,_#a65f4333)] disabled:opacity-60"
            value={title}
            placeholder={t("renameChatPlaceholder")}
            maxLength={200}
            disabled={pending}
            required
            onChange={(event) => setTitle(event.target.value)}
          />
          {error && (
            <p
              className="error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] p-3 leading-[1.6] mt-4 mb-0"
              role="alert"
            >
              {error}
            </p>
          )}
          <footer className="flex items-center justify-end gap-2 mt-5">
            <button
              type="button"
              disabled={pending}
              className="px-4 py-2 rounded-[8px] border-0 bg-transparent text-[14px] leading-5 text-text hover:bg-nav-hover hover:text-ink disabled:opacity-50"
              onClick={onCancel}
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              disabled={pending || !trimmed}
              className="inline-flex justify-center items-center gap-1.5 px-4 py-2 rounded-[8px] bg-accent text-surface text-[14px] leading-5 font-medium disabled:opacity-50"
            >
              {t("save")}
            </button>
          </footer>
        </form>
      </div>
    </dialog>
  );
}
