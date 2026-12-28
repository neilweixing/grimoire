import { useWorkspace } from "./context";
import type { Workspace, WorkspaceChat } from "./types";
import { useEffect, useRef, useState } from "react";
import {
  Folder,
  FolderOpen,
  Plus,
  X,
  LoaderCircle,
  ChevronRight,
} from "lucide-react";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import { ProjectChatList } from "./project-chat-list";
import { ProjectActions } from "./project-actions";
import { ProjectFoldersField } from "./project-folders-field";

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
  onRenameChat,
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
  onRenameChat?: (chat: WorkspaceChat) => void;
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
  const [paths, setPaths] = useState<string[]>([]);
  const [draftPath, setDraftPath] = useState("");
  const [selectingFolder, setSelectingFolder] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (openSignal) {
      setOpen(true);
      setName("");
      setPaths([]);
      setDraftPath("");
      setError("");
    }
  }, [openSignal]);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current?.close();
  }, [open]);
  const effectivePaths = (() => {
    const draft = draftPath.trim();
    if (!draft || paths.includes(draft)) return paths;
    return [...paths, draft];
  })();
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!effectivePaths.length) return;
    setPending(true);
    setError("");
    try {
      const workspace = await api<Workspace>("/pi/workspaces", {
        method: "POST",
        body: JSON.stringify({
          path: effectivePaths[0],
          ...(effectivePaths.length > 1
            ? { additionalPaths: effectivePaths.slice(1) }
            : {}),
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
      <section className={"project-section"} aria-label={t("projects")}>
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
              setPaths([]);
              setDraftPath("");
            }}
          >
            <Plus size={15} />
          </button>
        </SidebarSectionHeader>
        <nav
          id="sidebar-projects-list"
          className={"project-list [&[hidden]]:hidden flex flex-col gap-[3px]"}
          hidden={collapsed}
          aria-label={t("selectWorkspace")}
        >
          {workspaces.map((workspace) => {
            const isExpanded = expanded.includes(workspace.id);
            const hasRunning =
              !isExpanded &&
              chats.some(
                (chat) => chat.workspaceId === workspace.id && chat.running,
              );
            return (
              <div key={workspace.id} className="project-folder">
                <div
                  className={`project-row group/project-row relative flex items-center flex-nowrap w-full min-w-0 rounded-[8px] [&_.project-item]:flex-1 [&_.project-item]:w-auto [&_.project-item]:min-w-0 [&_.project-item]:gap-[7px] [&_.project-item]:pr-[3px] [&_.project-item_>_span:first-of-type]:min-w-0 [&:hover_.project-actions]:opacity-[1] [&:focus-within_.project-actions]:opacity-[1] [&:has([aria-haspopup=menu][aria-expanded=true])_.project-actions]:opacity-[1] ${workspace.id === current.id ? "selected bg-nav-selected" : "bg-transparent hover:bg-nav-hover focus-within:bg-nav-hover [&:has([aria-haspopup=menu][aria-expanded=true])]:bg-nav-hover"}`}
                >
                  <button
                    className={`project-item flex items-center gap-[10px] w-full min-h-[36px] pt-[8px] pr-[11px] pb-[8px] pl-[11px] rounded-[8px] bg-transparent text-ink text-left text-[length:var(--font-size-sidebar)] leading-[20px] [&_>_span:first-of-type]:overflow-hidden [&_>_span:first-of-type]:text-ellipsis [&_>_span:first-of-type]:whitespace-nowrap [&_>_span:first-of-type]:flex-1 [&_svg]:shrink-0 aria-[current=page]:font-semibold ${workspace.id === current.id ? "selected" : ""}`}
                    type="button"
                    title={[
                      workspace.path,
                      ...(workspace.additionalPaths ?? []),
                    ].join("\n")}
                    aria-expanded={isExpanded}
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
                      className={`project-chevron ml-[-3px] text-muted [transition:transform_0.15s] [&.project-expanded]:[transform:rotate(90deg)] ${isExpanded ? "project-expanded" : ""}`}
                    />
                    {isExpanded ? (
                      <FolderOpen size={15} className="text-accent" />
                    ) : (
                      <Folder size={15} className="text-accent" />
                    )}
                    <span>{workspace.name}</span>
                  </button>
                  {hasRunning && (
                    <span
                      role="status"
                      aria-label={t("chatRunning")}
                      className="project-running-indicator pointer-events-none absolute right-[5px] top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-[24px] h-[27px] text-muted group-hover/project-row:opacity-0 group-focus-within/project-row:opacity-0 group-has-[[aria-haspopup=menu][aria-expanded=true]]/project-row:opacity-0 [@media_(hover:_none)]:opacity-0"
                    >
                      <LoaderCircle
                        size={13}
                        className="animate-[spin_2s_linear_infinite] motion-reduce:animate-none"
                      />
                    </span>
                  )}
                  <ProjectActions
                    workspace={workspace}
                    onNewChat={() => onNewChat(workspace.id)}
                    onRenamed={onRenamed}
                    onDeleted={onDeleted}
                  />
                </div>
                {isExpanded && (
                  <ProjectChatList
                    workspace={workspace}
                    chats={chats.filter(
                      (chat) => chat.workspaceId === workspace.id,
                    )}
                    currentChatId={
                      workspace.id === current.id ? currentChatId : undefined
                    }
                    onOpenChat={onOpenChat}
                    onRenameChat={onRenameChat}
                    onDeleteChat={onDeleteChat}
                  />
                )}
              </div>
            );
          })}
        </nav>
      </section>
      <dialog
        className="project-dialog w-[500px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] p-0 overflow-y-auto border border-[var(--border)] rounded-[18px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)]"
        ref={dialog}
        onCancel={() => setOpen(false)}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialog.current) setOpen(false);
        }}
      >
        <div className="project-dialog-content p-6">
          <header className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-[20px] leading-7 font-semibold text-ink">
              {t("addProject")}
            </h2>
            <button
              className="icon-button inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
              type="button"
              aria-label={t("close")}
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          <form onSubmit={(event) => void add(event)} className="mt-5">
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
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <ProjectFoldersField
              open={open}
              paths={paths}
              draftPath={draftPath}
              onDraftPathChange={setDraftPath}
              onChange={setPaths}
              onError={setError}
              onSelectingChange={setSelectingFolder}
              disabled={pending}
            />
            {error && (
              <p
                role="alert"
                className="error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] p-3 leading-[1.6] mt-4 mb-0"
              >
                {error}
              </p>
            )}
            <footer className="flex items-center justify-end gap-2 mt-6">
              <button
                type="button"
                className="project-cancel px-4 py-2 rounded-full border-0 bg-transparent text-[13px] leading-5 text-text hover:bg-nav-hover hover:text-ink"
                onClick={() => setOpen(false)}
              >
                {t("cancel")}
              </button>
              <button
                className="workspace-add-confirm inline-flex justify-center items-center gap-1.5 px-5 py-2 rounded-full bg-accent text-surface text-[13px] leading-5 font-medium disabled:opacity-50"
                type="submit"
                disabled={pending || selectingFolder || !effectivePaths.length}
              >
                {pending && (
                  <LoaderCircle
                    size={14}
                    className="spin animate-grimoire-spin"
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
