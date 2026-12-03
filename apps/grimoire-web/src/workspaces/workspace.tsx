import { useWorkspace } from "./context";
import type { Workspace, WorkspaceChat } from "./types";
import { useEffect, useRef, useState } from "react";
import {
  Folder,
  FolderOpen,
  FolderPlus,
  Plus,
  X,
  LoaderCircle,
  ChevronRight,
} from "lucide-react";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import { ProjectChatList } from "./project-chat-list";
import { ProjectActions } from "./project-actions";

export function useSectionCollapsed(section: "projects" | "recent") {
  const key = `grimoire.sidebar.${section}.collapsed`;
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(key) === "true";
    } catch {
      return false;
    }
  });
  return [
    collapsed,
    () =>
      setCollapsed((current) => {
        const next = !current;
        try {
          localStorage.setItem(key, String(next));
        } catch {}
        return next;
      }),
  ] as const;
}
export function SidebarSectionHeader({
  section,
  collapsed,
  onToggle,
  children,
}: {
  section: "projects" | "recent";
  collapsed: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      className={`sidebar-section-heading flex items-center justify-between pt-0 pr-[5px] pb-[7px] pl-[10px] text-muted text-[13px] [&_.icon-button]:w-[24px] [&_.icon-button]:h-[24px] [&:hover_.section-toggle]:opacity-[1] [&:hover_.section-toggle]:pointer-events-auto [&:focus-within_.section-toggle]:opacity-[1] [&:focus-within_.section-toggle]:pointer-events-auto ${section === "recent" ? "recent-heading mt-[28px]" : ""}`}
    >
      <div className={"section-heading-title flex items-center gap-[3px]"}>
        <span>{t(section)}</span>
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] section-toggle opacity-0 pointer-events-none [transition:opacity_120ms_ease] [&_svg]:[transition:transform_120ms_ease] [&_.section-expanded]:[transform:rotate(90deg)] [@media_(hover:_none)]:opacity-[1] [@media_(hover:_none)]:pointer-events-auto"
          }
          aria-expanded={!collapsed}
          aria-controls={`sidebar-${section}-list`}
          aria-label={t(
            section === "projects"
              ? collapsed
                ? "expandProjects"
                : "collapseProjects"
              : collapsed
                ? "expandRecent"
                : "collapseRecent",
          )}
          onClick={onToggle}
        >
          <ChevronRight
            size={14}
            className={collapsed ? "" : "section-expanded"}
          />
        </button>
      </div>
      {children && (
        <div className={"section-heading-actions flex items-center gap-[2px]"}>
          {children}
        </div>
      )}
    </div>
  );
}
export function WorkspacePicker({
  workspaces,
  onSelect,
  onAdded,
  chats,
  currentChatId,
  onOpenChat,
  onDeleteChat,
  onNewChat,
  onRenamed,
  onDeleted,
  openSignal = 0,
}: {
  workspaces: Workspace[];
  onSelect: (id: string) => void;
  onAdded: (workspace: Workspace) => void;
  chats: WorkspaceChat[];
  currentChatId: string;
  onOpenChat: (workspaceId: string, threadId: string) => void;
  onDeleteChat: (chat: WorkspaceChat) => void;
  onNewChat: (workspaceId: string) => void;
  onRenamed: (workspace: Workspace) => void;
  onDeleted: (workspaceId: string) => void;
  openSignal?: number;
}) {
  const { t } = useI18n();
  const current = useWorkspace();
  const [collapsed, toggleSection] = useSectionCollapsed("projects");
  const [expanded, setExpanded] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("grimoire.expandedProjects") || "[]",
      );
      return [
        ...new Set([
          ...(Array.isArray(saved)
            ? saved.filter((id) => typeof id === "string")
            : []),
          current.id,
        ]),
      ];
    } catch {
      return [current.id];
    }
  });
  const toggle = (id: string) => {
    const next = expanded.includes(id)
      ? expanded.filter((entry) => entry !== id)
      : [...expanded, id];
    setExpanded(next);
    try {
      localStorage.setItem("grimoire.expandedProjects", JSON.stringify(next));
    } catch {}
  };
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [selectingFolder, setSelectingFolder] = useState(false);
  const folderRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    if (!open) folderRequest.current?.abort();
    return () => folderRequest.current?.abort();
  }, [open]);
  const browseFolder = async () => {
    const controller = new AbortController();
    folderRequest.current = controller;
    setSelectingFolder(true);
    setError("");
    try {
      const selected = await api<{ path: string | null }>(
        "/pi/folders/select",
        {
          method: "POST",
          body: JSON.stringify({ initialPath: path }),
          signal: controller.signal,
        },
      );
      if (selected.path && !controller.signal.aborted) setPath(selected.path);
    } catch {
      if (!controller.signal.aborted) setError(t("nativeFolderPickerFailed"));
    } finally {
      if (folderRequest.current === controller) setSelectingFolder(false);
    }
  };
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (openSignal) {
      setOpen(true);
      setName("");
      setPath("");
      setError("");
    }
  }, [openSignal]);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current?.close();
  }, [open]);
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const workspace = await api<Workspace>("/pi/workspaces", {
        method: "POST",
        body: JSON.stringify({
          path,
          ...(name.trim() ? { name: name.trim() } : {}),
        }),
      });
      onAdded(workspace);
      setOpen(false);
    } catch {
      setError(t("workspaceAddFailed"));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <section
        className={"project-section mt-[23px]"}
        aria-label={t("projects")}
      >
        <SidebarSectionHeader
          section="projects"
          collapsed={collapsed}
          onToggle={toggleSection}
        >
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("addProject")}
            onClick={() => {
              setOpen(true);
              setError("");
              setName("");
              setPath("");
            }}
          >
            <Plus size={15} />
          </button>
        </SidebarSectionHeader>
        <nav
          id="sidebar-projects-list"
          className={
            "project-list [&[hidden]]:hidden flex flex-col gap-[3px] max-h-[42vh] overflow-y-auto"
          }
          hidden={collapsed}
          aria-label={t("selectWorkspace")}
        >
          {workspaces.map((workspace) => (
            <div key={workspace.id} className="project-folder">
              <div
                className={`project-row flex items-center flex-nowrap w-full min-w-0 rounded-[8px] [&_.project-item]:flex-1 [&_.project-item]:w-auto [&_.project-item]:min-w-0 [&_.project-item]:gap-[7px] [&_.project-item]:pr-[3px] [&_.project-item_>_span:first-of-type]:min-w-0 [&:hover_.project-actions]:opacity-[1] [&:focus-within_.project-actions]:opacity-[1] [&.selected_.project-actions]:opacity-[1] ${workspace.id === current.id ? "selected bg-nav-selected" : "bg-transparent [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&:focus-within]:[background:var(--theme-hover,_#ebe4db)] [&:has([aria-haspopup=menu][aria-expanded=true])]:[background:var(--theme-hover,_#ebe4db)]"}`}
              >
                <button
                  className={`project-item flex items-center gap-[10px] w-full min-h-[36px] pt-[8px] pr-[11px] pb-[8px] pl-[11px] rounded-[8px] bg-transparent text-ink text-left text-[length:var(--font-size-sidebar)] leading-[20px] [&_>_span:first-of-type]:overflow-hidden [&_>_span:first-of-type]:text-ellipsis [&_>_span:first-of-type]:whitespace-nowrap [&_>_span:first-of-type]:flex-1 [&_svg]:shrink-0 aria-[current=page]:font-semibold ${workspace.id === current.id ? "selected" : ""}`}
                  type="button"
                  title={workspace.path}
                  aria-expanded={expanded.includes(workspace.id)}
                  aria-current={
                    workspace.id === current.id ? "page" : undefined
                  }
                  onClick={() => {
                    if (workspace.id === current.id) toggle(workspace.id);
                    else {
                      const next = [...new Set([...expanded, workspace.id])];
                      try {
                        localStorage.setItem(
                          "grimoire.expandedProjects",
                          JSON.stringify(next),
                        );
                      } catch {}
                      onSelect(workspace.id);
                    }
                  }}
                >
                  <ChevronRight
                    size={11}
                    className={`project-chevron ml-[-3px] text-muted [transition:transform_0.15s] [&.project-expanded]:[transform:rotate(90deg)] ${expanded.includes(workspace.id) ? "project-expanded" : ""}`}
                  />
                  {expanded.includes(workspace.id) ? (
                    <FolderOpen size={15} className="text-accent" />
                  ) : (
                    <Folder size={15} className="text-accent" />
                  )}
                  <span>{workspace.name}</span>
                </button>
                <ProjectActions
                  workspace={workspace}
                  onNewChat={() => onNewChat(workspace.id)}
                  onRenamed={onRenamed}
                  onDeleted={onDeleted}
                />
              </div>
              {expanded.includes(workspace.id) && (
                <ProjectChatList
                  workspace={workspace}
                  chats={chats.filter(
                    (chat) => chat.workspaceId === workspace.id,
                  )}
                  currentChatId={
                    workspace.id === current.id ? currentChatId : undefined
                  }
                  onOpenChat={onOpenChat}
                  onDeleteChat={onDeleteChat}
                />
              )}
            </div>
          ))}
        </nav>
      </section>
      <dialog
        className={
          "project-dialog [&_.folder-path-control_input]:flex-1 [&_.folder-path-control_input]:min-w-0 [&_.folder-path-control_input]:mt-0 w-[520px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] pt-0 pr-0 pb-0 pl-0 overflow-y-auto [border:1px_solid_var(--border)] rounded-[18px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)] [&_header]:flex [&_header]:items-center [&_header]:justify-between [&_h2]:mt-[20px] [&_h2]:mr-0 [&_h2]:mb-[8px] [&_h2]:ml-0 [&_h2]:text-ink [&_h2]:text-[22px] [&_h2]:[font-weight:550] [&_label]:block [&_label]:mt-[18px] [&_label]:text-[12px] [&_label]:text-ink [&_input]:block [&_input]:w-full [&_input]:mt-[9px] [&_input]:pt-[11px] [&_input]:pr-[12px] [&_input]:pb-[11px] [&_input]:pl-[12px] [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[8px] [&_input]:bg-canvas [&_input]:text-ink [&_input]:text-[12px] [&_.field-hint]:mt-[9px] [&_.field-hint]:mr-0 [&_.field-hint]:mb-[22px] [&_.field-hint]:ml-0 [&_footer]:flex [&_footer]:justify-end [&_footer]:gap-[9px] [&_footer]:[border-top:1px_solid_var(--border)] [&_footer]:pt-[19px]"
        }
        ref={dialog}
        onCancel={() => setOpen(false)}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialog.current) setOpen(false);
        }}
      >
        <div
          className={
            "project-dialog-content pt-[26px] pr-[26px] pb-[26px] pl-[26px]"
          }
        >
          <header>
            <div
              className={
                "project-dialog-icon grid [place-items:center] w-[44px] h-[44px] rounded-[12px] bg-accent-soft text-accent"
              }
            >
              <FolderPlus size={22} />
            </div>
            <button
              className={
                "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
              }
              type="button"
              aria-label={t("close")}
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          <h2>{t("addProject")}</h2>
          <p
            className={
              "project-dialog-description mt-0 mr-0 mb-[25px] ml-0 text-[12px] leading-[1.8] text-muted"
            }
          >
            {t("projectDescription")}
          </p>
          <form onSubmit={(event) => void add(event)}>
            <label>
              {t("projectName")}
              <input
                autoFocus
                value={name}
                placeholder={t("projectNamePlaceholder")}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              {t("folderPath")}
              <div
                className={
                  "folder-path-control flex items-center gap-[8px] mt-[9px]"
                }
              >
                <input
                  aria-label={t("folderPath")}
                  value={path}
                  placeholder="/absolute/path/to/project"
                  onChange={(event) => setPath(event.target.value)}
                  required
                />
                <button
                  type="button"
                  className={
                    "folder-browse-button inline-flex items-center justify-center gap-[6px] shrink-0 pt-[11px] pr-[13px] pb-[11px] pl-[13px] [border:1px_solid_var(--border)] rounded-[8px] bg-accent-soft text-text text-[12px]"
                  }
                  disabled={pending || selectingFolder}
                  onClick={() => void browseFolder()}
                >
                  {selectingFolder ? (
                    <LoaderCircle
                      size={15}
                      className={"spin animate-grimoire-spin"}
                    />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {t("browseFolders")}
                </button>
              </div>
            </label>

            {error && (
              <p
                role="alert"
                className={
                  "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                }
              >
                {error}
              </p>
            )}
            <footer>
              <button
                type="button"
                className={
                  "project-cancel pt-[10px] pr-[16px] pb-[10px] pl-[16px] [border:1px_solid_var(--border)] rounded-[8px] bg-transparent text-[12px]"
                }
                onClick={() => setOpen(false)}
              >
                {t("cancel")}
              </button>
              <button
                className={
                  "workspace-add-confirm flex justify-center items-center gap-[6px] pt-[10px] pr-[16px] pb-[10px] pl-[16px] rounded-[8px] bg-accent text-surface text-[12px]"
                }
                type="submit"
                disabled={pending || selectingFolder || !path.trim()}
              >
                {pending && (
                  <LoaderCircle
                    size={13}
                    className={"spin animate-grimoire-spin"}
                  />
                )}
                {t("addProject")}
              </button>
            </footer>
          </form>
        </div>
      </dialog>
    </>
  );
}
