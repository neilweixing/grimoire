import { writeClipboardText } from "../desktop/clipboard";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Copy,
  Folder,
  MoreHorizontal,
  Pencil,
  SquarePen,
  X,
} from "lucide-react";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import type { Workspace } from "./types";
import { ConfirmDialog } from "../shared/ui/confirm-dialog";
import { ProjectFoldersField } from "./project-folders-field";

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
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(workspace.name);
  const [additionalPaths, setAdditionalPaths] = useState<string[]>(
    workspace.additionalPaths ?? [],
  );
  const [draftPath, setDraftPath] = useState("");
  const [selectingFolder, setSelectingFolder] = useState(false);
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
    if (editing && !dialog.current?.open) dialog.current?.showModal();
    if (!editing && dialog.current?.open) dialog.current?.close();
  }, [editing]);
  const effectiveAdditional = (() => {
    const draft = draftPath.trim();
    if (!draft || draft === workspace.path || additionalPaths.includes(draft))
      return additionalPaths;
    return [...additionalPaths, draft];
  })();
  const saveProject = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const updated = await api<Workspace>(`/pi/workspaces/${workspace.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          additionalPaths: effectiveAdditional,
        }),
      });
      onRenamed(updated);
      setEditing(false);
    } catch {
      setError(t("projectUpdateFailed"));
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
              "project-more-menu fixed z-[100] w-[190px] [-webkit-app-region:no-drag] pt-[5px] pr-[5px] pb-[5px] pl-[5px] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] [&_>_button]:flex [&_>_button]:items-center [&_>_button]:gap-[9px] [&_>_button]:w-full [&_>_button]:pt-[10px] [&_>_button]:pr-[10px] [&_>_button]:pb-[10px] [&_>_button]:pl-[10px] [&_>_button]:rounded-[var(--menu-row-radius)] [&_>_button]:bg-transparent [&_>_button]:text-left [&_>_button]:text-ink [&_>_button]:text-[12px] [&_>_button:hover]:bg-accent-soft [&_p]:text-[11px] [&_p]:mt-[8px] [&_p]:mr-[8px] [&_p]:mb-[8px] [&_p]:ml-[8px] [&_>_button.danger-menu-item]:[color:var(--theme-danger,_#a34e3a)]"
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
                setAdditionalPaths(workspace.additionalPaths ?? []);
                setDraftPath("");
                setError("");
                setMenu(undefined);
                setEditing(true);
              }}
            >
              <Pencil size={14} />
              {t("editProject")}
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
        className="project-dialog w-[500px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] p-0 overflow-y-auto border border-[var(--border)] rounded-[18px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)]"
        ref={dialog}
        onCancel={() => setEditing(false)}
        onClose={() => setEditing(false)}
        onClick={(event) => {
          if (event.target === dialog.current) setEditing(false);
        }}
      >
        <div className="project-dialog-content p-6">
          <header className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-[20px] leading-7 font-semibold text-ink">
              {t("editProject")}
            </h2>
            <button
              type="button"
              className="icon-button inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
              aria-label={t("close")}
              onClick={() => setEditing(false)}
            >
              <X size={18} />
            </button>
          </header>
          <form onSubmit={(event) => void saveProject(event)} className="mt-5">
            <div className="flex items-center h-[44px] rounded-[10px] border border-[var(--border)] bg-canvas overflow-hidden focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--theme-focus,_#a65f4333)] transition-colors">
              <span className="flex items-center justify-center w-11 h-full border-r border-[var(--border)] text-muted shrink-0">
                <Folder size={16} />
              </span>
              <input
                autoFocus
                aria-label={t("projectName")}
                className="flex-1 min-w-0 h-full px-3.5 bg-transparent border-0 text-[13px] leading-5 text-ink placeholder:text-muted outline-none"
                value={name}
                placeholder={t("projectNamePlaceholder")}
                maxLength={80}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <ProjectFoldersField
              open={editing}
              primaryPath={workspace.path}
              paths={additionalPaths}
              draftPath={draftPath}
              onDraftPathChange={setDraftPath}
              onChange={setAdditionalPaths}
              onError={setError}
              onSelectingChange={setSelectingFolder}
              disabled={pending}
            />
            {error && (
              <p
                className="error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] p-3 leading-[1.6] mt-4 mb-0"
                role="alert"
              >
                {error}
              </p>
            )}
            <footer className="flex items-center justify-between gap-3 mt-6">
              <button
                type="button"
                className="px-4 py-2 rounded-[10px] border-0 bg-[var(--theme-danger-soft,_#fbefeb)] text-[var(--theme-danger,_#a05f45)] text-[13px] leading-5 font-medium hover:opacity-90 disabled:opacity-50"
                disabled={pending || selectingFolder}
                onClick={() => {
                  setEditing(false);
                  setError("");
                  setDeleting(true);
                }}
              >
                {t("removeLocalProject")}
              </button>
              <div className="flex items-center gap-2">
                <button
                  className="project-cancel px-4 py-2 rounded-full border-0 bg-transparent text-[13px] leading-5 text-text hover:bg-nav-hover hover:text-ink"
                  type="button"
                  onClick={() => setEditing(false)}
                >
                  {t("cancel")}
                </button>
                <button
                  className="workspace-add-confirm inline-flex justify-center items-center gap-1.5 px-5 py-2 rounded-full bg-accent text-surface text-[13px] leading-5 font-medium disabled:opacity-50"
                  type="submit"
                  disabled={pending || selectingFolder || !name.trim()}
                >
                  {t("save")}
                </button>
              </div>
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
