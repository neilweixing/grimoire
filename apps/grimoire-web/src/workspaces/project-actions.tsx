import { writeClipboardText } from "../desktop/clipboard";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, MoreHorizontal, Pencil, SquarePen, X } from "lucide-react";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import type { Workspace } from "./types";
import { ConfirmDialog } from "../shared/ui/confirm-dialog";

export function ProjectActions({
  workspace,
  onNewChat,
  onRenamed,
  onDeleted,
}: {
  workspace: Workspace;
  onNewChat: () => void;
  onRenamed: (workspace: Workspace) => void;
  onDeleted: (workspaceId: string) => void;
}) {
  const { t } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [menu, setMenu] = useState<{ left: number; top: number }>();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(workspace.name);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  useEffect(() => {
    if (!menu) return;
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: PointerEvent) => {
      if (
        !panel.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setMenu(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(undefined);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  useEffect(() => {
    if (renaming && !dialog.current?.open) dialog.current?.showModal();
    if (!renaming && dialog.current?.open) dialog.current?.close();
  }, [renaming]);
  const rename = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const updated = await api<Workspace>(`/pi/workspaces/${workspace.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      onRenamed(updated);
      setRenaming(false);
    } catch {
      setError(t("projectRenameFailed"));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <div
        className={
          "project-actions flex items-center flex-none gap-[1px] pr-[5px] opacity-0 [&_.icon-button]:w-[24px] [&_.icon-button]:h-[27px] [&_.icon-button:hover]:bg-transparent [&_.icon-button:hover]:text-ink [@media_(hover:_none)]:opacity-[1]"
        }
      >
        <button
          ref={trigger}
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
          }
          aria-label={`${t("projectActions")}: ${workspace.name}`}
          title={t("projectActions")}
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          onClick={() => {
            const rect = trigger.current!.getBoundingClientRect();
            setMenu(
              menu
                ? undefined
                : {
                    left: Math.max(
                      8,
                      Math.min(rect.right + 6, window.innerWidth - 198),
                    ),
                    top: Math.max(
                      8,
                      Math.min(rect.top, window.innerHeight - 130),
                    ),
                  },
            );
            setCopied(false);
            setError("");
          }}
        >
          <MoreHorizontal size={15} />
        </button>
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
          }
          aria-label={`${t("newChat")}: ${workspace.name}`}
          title={t("newChat")}
          onClick={onNewChat}
        >
          <SquarePen size={14} />
        </button>
      </div>
      {menu &&
        createPortal(
          <div
            ref={panel}
            className={
              "project-more-menu fixed z-[100] w-[190px] pt-[5px] pr-[5px] pb-[5px] pl-[5px] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] [&_>_button]:flex [&_>_button]:items-center [&_>_button]:gap-[9px] [&_>_button]:w-full [&_>_button]:pt-[10px] [&_>_button]:pr-[10px] [&_>_button]:pb-[10px] [&_>_button]:pl-[10px] [&_>_button]:rounded-[var(--menu-row-radius)] [&_>_button]:bg-transparent [&_>_button]:text-left [&_>_button]:text-ink [&_>_button]:text-[12px] [&_>_button:hover]:bg-accent-soft [&_p]:text-[11px] [&_p]:mt-[8px] [&_p]:mr-[8px] [&_p]:mb-[8px] [&_p]:ml-[8px] [&_>_button.danger-menu-item]:[color:var(--theme-danger,_#a34e3a)]"
            }
            style={menu}
            role="menu"
            aria-label={`${t("projectActions")}: ${workspace.name}`}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setName(workspace.name);
                setError("");
                setMenu(undefined);
                setRenaming(true);
              }}
            >
              <Pencil size={14} />
              {t("renameProject")}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void writeClipboardText(workspace.path)
                  .then(() => setCopied(true))
                  .catch(() => setError(t("copyPathFailed")));
              }}
            >
              <Copy size={14} />
              {copied ? t("copied") : t("copyFolderPath")}
            </button>
            <div className="model-menu-divider" />
            <button
              type="button"
              role="menuitem"
              className="danger-menu-item"
              onClick={() => {
                setMenu(undefined);
                setError("");
                setDeleting(true);
              }}
            >
              <X size={14} />
              {t("deleteProject")}
            </button>
            {error && (
              <p
                className={"error-text [color:var(--theme-danger,_#a05f45)]"}
                role="alert"
              >
                {error}
              </p>
            )}
          </div>,
          trigger.current?.closest(":popover-open") ?? document.body,
        )}
      <dialog
        className={
          "project-dialog [&_.folder-path-control_input]:flex-1 [&_.folder-path-control_input]:min-w-0 [&_.folder-path-control_input]:mt-0 w-[520px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] pt-0 pr-0 pb-0 pl-0 overflow-y-auto [border:1px_solid_var(--border)] rounded-[18px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)] [&_header]:flex [&_header]:items-center [&_header]:justify-between [&_h2]:mt-[20px] [&_h2]:mr-0 [&_h2]:mb-[8px] [&_h2]:ml-0 [&_h2]:text-ink [&_h2]:text-[22px] [&_h2]:[font-weight:550] [&_label]:block [&_label]:mt-[18px] [&_label]:text-[12px] [&_label]:text-ink [&_input]:block [&_input]:w-full [&_input]:mt-[9px] [&_input]:pt-[11px] [&_input]:pr-[12px] [&_input]:pb-[11px] [&_input]:pl-[12px] [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[8px] [&_input]:bg-canvas [&_input]:text-ink [&_input]:text-[12px] [&_.field-hint]:mt-[9px] [&_.field-hint]:mr-0 [&_.field-hint]:mb-[22px] [&_.field-hint]:ml-0 [&_footer]:flex [&_footer]:justify-end [&_footer]:gap-[9px] [&_footer]:[border-top:1px_solid_var(--border)] [&_footer]:pt-[19px]"
        }
        ref={dialog}
        onCancel={() => setRenaming(false)}
        onClose={() => setRenaming(false)}
        onClick={(event) => {
          if (event.target === dialog.current) setRenaming(false);
        }}
      >
        <div
          className={
            "project-dialog-content pt-[26px] pr-[26px] pb-[26px] pl-[26px]"
          }
        >
          <header>
            <h2>{t("renameProject")}</h2>
            <button
              type="button"
              className={
                "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
              }
              aria-label={t("close")}
              onClick={() => setRenaming(false)}
            >
              <X size={18} />
            </button>
          </header>
          <form onSubmit={(event) => void rename(event)}>
            <label>
              {t("projectName")}
              <input
                autoFocus
                value={name}
                maxLength={80}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <p
              className={
                "project-folder-path text-muted text-[11px] [overflow-wrap:anywhere] leading-[1.7] mt-[14px] mr-0 mb-[22px] ml-0"
              }
            >
              {workspace.path}
            </p>
            {error && (
              <p
                className={
                  "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                }
                role="alert"
              >
                {error}
              </p>
            )}
            <footer>
              <button
                className={
                  "project-cancel pt-[10px] pr-[16px] pb-[10px] pl-[16px] [border:1px_solid_var(--border)] rounded-[8px] bg-transparent text-[12px]"
                }
                type="button"
                onClick={() => setRenaming(false)}
              >
                {t("cancel")}
              </button>
              <button
                className={
                  "workspace-add-confirm flex justify-center items-center gap-[6px] pt-[10px] pr-[16px] pb-[10px] pl-[16px] rounded-[8px] bg-accent text-surface text-[12px]"
                }
                type="submit"
                disabled={pending || !name.trim()}
              >
                {t("save")}
              </button>
            </footer>
          </form>
        </div>
      </dialog>
      <ConfirmDialog
        open={deleting}
        title={`${t("deleteProject")}: ${workspace.name}`}
        description={t("deleteProjectDescription")}
        confirmLabel={t("deleteProject")}
        pending={deletePending}
        error={error}
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeletePending(true);
          setError("");
          void api(`/pi/workspaces/${workspace.id}`, { method: "DELETE" })
            .then(() => {
              setDeleting(false);
              onDeleted(workspace.id);
            })
            .catch(() => setError(t("deleteProjectFailed")))
            .finally(() => setDeletePending(false));
        }}
      />
    </>
  );
}
