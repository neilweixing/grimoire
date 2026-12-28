import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { useScrollbarActivity } from "./shared/ui/use-scrollbar-activity";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { Puzzle, PanelLeftClose, PanelLeftOpen, SquarePen } from "lucide-react";
import { DEMO_PROVIDER_ID, type ProviderSettings } from "@grimoire/core";
import { api } from "./shared/api/api";
import { useI18n } from "./i18n/i18n";
import { Settings } from "./settings/settings";
import { SettingsFooter } from "./desktop/desktop-updates";
import { Plugins } from "./integrations/plugins";
import { ChatThread, GrimoireMark } from "./chat/thread";
import { usePiMetrics } from "./chat/metrics/pi-metrics";
import { useGrimoireChat } from "./chat/use-chat";
import { ChatRowAction } from "./workspaces/chat-row-action";
import {
  ChatContextMenu,
  RenameChatDialog,
  useChatContextMenu,
} from "./workspaces/chat-context-menu";
import {
  chatKey,
  clearWorkspaceChatTracking,
  reconcileCompletedChats,
} from "./workspaces/chat-completion";
import {
  CollapsibleSidebar,
  type CollapsibleSidebarHandle,
} from "./workspaces/collapsible-sidebar";
import { ConfirmDialog } from "./shared/ui/confirm-dialog";
import { BrowserDrawer, BrowserTopbar } from "./browser/browser-drawer";
import {
  useSessionDrawer,
  type DrawerSessions,
} from "./browser/use-session-drawer";
import { ChangesPanel } from "./workspaces/changes-drawer";
import { FilesPanel } from "./workspaces/files-drawer";
import { useWorkspaceGitStatus } from "./workspaces/git-changes";
import { WorkspaceContext } from "./workspaces/context";
import {
  useSectionCollapsed,
  SidebarSectionHeader,
  WorkspacePicker,
} from "./workspaces/workspace";
import { workspaceApi } from "./workspaces/api";
import { connectCatalogStream } from "./workspaces/catalog-events";
import { CatalogStore } from "./workspaces/catalog-store";
import { visibleChatTitle } from "./workspaces/chat-title";
import { compareChatsByActivity } from "./workspaces/chat-order";
import { type Workspace, type WorkspaceChat } from "./workspaces/types";

export function App() {
  useScrollbarActivity();
  const { t } = useI18n();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedId, setSelectedId] = useState(() => {
    try {
      return localStorage.getItem("grimoire.workspace") || "default";
    } catch {
      return "default";
    }
  });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [target, setTarget] = useState<{
    workspaceId: string;
    threadId?: string;
  }>();
  const [drawerSessions] = useState<DrawerSessions>(() => new Map());
  const [catalogStore] = useState(() => new CatalogStore());
  const [catalogError, setCatalogError] = useState(false);
  const [, setCatalogRevision] = useState(0);
  const [deletedChatKeys, setDeletedChatKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  useEffect(
    () => catalogStore.view().subscribe(() => setCatalogRevision((v) => v + 1)),
    [catalogStore],
  );
  useEffect(() => {
    const stream = connectCatalogStream({
      onState: (state, update) => {
        setCatalogError(false);
        catalogStore.setState(state, { snapshot: update.snapshot });
      },
      onError: setCatalogError,
    });
    return () => stream.close();
  }, [catalogStore]);
  const runningChatsRef = useRef<Map<string, boolean>>(new Map());
  const [completedChats, setCompletedChats] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const completedChatsRef = useRef<ReadonlySet<string>>(completedChats);
  completedChatsRef.current = completedChats;
  const syncChatCompletion = useCallback(
    (
      chats: readonly WorkspaceChat[],
      activeChatKey: string | undefined,
      viewingChat: boolean,
    ) => {
      const result = reconcileCompletedChats({
        previousRunning: runningChatsRef.current,
        previousCompleted: completedChatsRef.current,
        chats,
        activeChatKey,
        viewingChat,
      });
      runningChatsRef.current = result.nextRunning;
      if (result.changed) setCompletedChats(result.nextCompleted);
    },
    [],
  );
  const forgetChat = useCallback(
    (workspaceId: string, threadId: string) => {
      const key = chatKey(workspaceId, threadId);
      setDeletedChatKeys((previous) => new Set([...previous, key]));
      drawerSessions.delete(key);
      runningChatsRef.current.delete(key);
      if (completedChatsRef.current.has(key)) {
        const next = new Set(completedChatsRef.current);
        next.delete(key);
        setCompletedChats(next);
      }
    },
    [drawerSessions],
  );
  const load = async () => {
    try {
      setWorkspaces(await api<Workspace[]>("/pi/workspaces"));
      setLoaded(true);
      setError("");
    } catch (error) {
      console.error("Workspace loading failed:", error);
      setError(t("workspaceLoadFailed"));
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const select = (id: string) => {
    setTarget(undefined);
    setSelectedId(id);
    try {
      localStorage.setItem("grimoire.workspace", id);
    } catch {}
  };
  const workspace =
    workspaces.find((entry) => entry.id === selectedId) ?? workspaces[0];
  const added = (entry: Workspace, activate = true) => {
    setWorkspaces((previous) =>
      previous.some((workspace) => workspace.id === entry.id)
        ? previous
        : [...previous, entry],
    );
    if (activate) select(entry.id);
  };
  const renamed = (entry: Workspace) =>
    setWorkspaces((previous) =>
      previous.map((workspace) =>
        workspace.id === entry.id ? entry : workspace,
      ),
    );
  const deleted = (id: string) => {
    setWorkspaces((previous) =>
      previous.filter((workspace) => workspace.id !== id),
    );
    for (const key of drawerSessions.keys()) {
      if (key.startsWith(`${id}:`)) drawerSessions.delete(key);
    }
    const cleaned = clearWorkspaceChatTracking(
      runningChatsRef.current,
      completedChatsRef.current,
      id,
    );
    if (cleaned.changed) setCompletedChats(cleaned.nextCompleted);
    setTarget(undefined);
    try {
      localStorage.removeItem(`grimoire.pi.activeThread.${id}`);
      if (id === selectedId) localStorage.removeItem("grimoire.workspace");
    } catch {}
    if (id === selectedId)
      setSelectedId(
        workspaces.find((workspace) => workspace.id !== id)?.id ?? "",
      );
  };
  if (!workspace && loaded) return <EmptyProjects onAdded={added} />;
  if (!workspace)
    return (
      <div
        className={
          "workspace-loading flex items-center justify-center gap-[16px] min-h-[100dvh] text-muted text-[13px]"
        }
        role="status"
      >
        {error || t("connecting")}
        {error && (
          <button
            className={
              "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
            }
            onClick={() => void load()}
          >
            {t("retryConnection")}
          </button>
        )}
      </div>
    );
  return (
    <WorkspaceContext.Provider value={workspace}>
      <WorkspaceApp
        key={workspace.id}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        overviewOpen={overviewOpen}
        onOverviewOpenChange={setOverviewOpen}
        workspace={workspace}
        workspaces={workspaces}
        deletedChatKeys={deletedChatKeys}
        onSelect={select}
        target={target}
        onNewChat={(id) => {
          select(id);
          setTarget({ workspaceId: id });
        }}
        onRenamed={renamed}
        onDeleted={deleted}
        onOpenChat={(workspaceId, threadId) => {
          try {
            localStorage.setItem(
              `grimoire.pi.activeThread.${workspaceId}`,
              threadId,
            );
          } catch {}
          select(workspaceId);
          setTarget({ workspaceId, threadId });
        }}
        onAdded={added}
        drawerSessions={drawerSessions}
        completedChats={completedChats}
        onSyncChatCompletion={syncChatCompletion}
        onForgetChat={forgetChat}
        catalogStore={catalogStore}
        catalogError={catalogError}
      />
    </WorkspaceContext.Provider>
  );
}

function WorkspaceApp({
  sidebarOpen,
  setSidebarOpen,
  overviewOpen,
  onOverviewOpenChange,
  workspace,
  workspaces,
  deletedChatKeys,
  onSelect: handleSelect,
  onAdded: handleAdded,
  target,
  onOpenChat: handleOpenChat,
  onNewChat: handleNewChat,
  onRenamed,
  onDeleted,
  drawerSessions,
  completedChats,
  onSyncChatCompletion,
  onForgetChat,
  catalogStore,
  catalogError,
}: {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  overviewOpen: boolean;
  onOverviewOpenChange: (open: boolean) => void;
  workspace: Workspace;
  workspaces: Workspace[];
  deletedChatKeys: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onAdded: (workspace: Workspace, activate: boolean) => void;
  target?: { workspaceId: string; threadId?: string };
  onOpenChat: (workspaceId: string, threadId: string) => void;
  onNewChat: (workspaceId: string) => void;
  onRenamed: (workspace: Workspace) => void;
  onDeleted: (workspaceId: string) => void;
  drawerSessions: DrawerSessions;
  completedChats: ReadonlySet<string>;
  onSyncChatCompletion: (
    chats: readonly WorkspaceChat[],
    activeChatKey: string | undefined,
    viewingChat: boolean,
  ) => void;
  onForgetChat: (workspaceId: string, threadId: string) => void;
  catalogStore: CatalogStore;
  catalogError: boolean;
}) {
  const { t } = useI18n();
  const chat = useGrimoireChat(workspace.id, workspace.path);
  const sidebar = useRef<CollapsibleSidebarHandle>(null);
  const dismissSidebarPreview = () => sidebar.current?.dismissPreview();
  const onSelect = (id: string) => {
    if (!chat.canSelectWorkspace(id)) return;
    handleSelect(id);
    dismissSidebarPreview();
  };
  const onNewChat = (id: string) => {
    if (!chat.canSelectWorkspace(id)) return;
    handleNewChat(id);
    dismissSidebarPreview();
  };
  const onOpenChat = (id: string, threadId: string) => {
    if (!chat.canSelectWorkspace(id)) return;
    handleOpenChat(id, threadId);
    dismissSidebarPreview();
  };
  const onAdded = (entry: Workspace) =>
    handleAdded(entry, chat.canSelectWorkspace(entry.id));
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const recentContextMenu = useChatContextMenu();
  const [overviewHeight, setOverviewHeight] = useState<number | null>(null);
  const [recentCollapsed, toggleRecent] = useSectionCollapsed("recent");
  useEffect(() => {
    if (target?.workspaceId === workspace.id) {
      setPluginsOpen(false);
      if (target.threadId) chat.selectChat(target.threadId);
      else chat.createChat();
    }
  }, [target, workspace.id]);
  useEffect(() => {
    if (!chat.currentRemoteId) return;
    catalogStore.setLocalRunning(
      workspace.id,
      chat.currentRemoteId,
      chat.isRunning,
    );
  }, [catalogStore, workspace.id, chat.currentRemoteId, chat.isRunning]);
  const catalog = catalogStore.view();
  const mergedChats = new Map<string, WorkspaceChat>();
  for (const entry of workspaces) {
    for (const thread of catalog.getThreads(entry.id)) {
      mergedChats.set(chatKey(entry.id, thread.id), {
        ...thread,
        running:
          entry.id === workspace.id && thread.id === chat.currentRemoteId
            ? chat.isRunning
            : (catalog.getRunning(entry.id, thread.id) ?? thread.running),
      });
    }
  }
  for (const conversation of chat.conversations) {
    const key = chatKey(workspace.id, conversation.remoteId);
    const saved = mergedChats.get(key);
    mergedChats.set(key, {
      ...saved,
      id: conversation.remoteId,
      title:
        catalog.getTitle(workspace.id, conversation.remoteId) ||
        conversation.title ||
        saved?.title ||
        "",
      workspaceId: workspace.id,
      running:
        conversation.remoteId === chat.currentRemoteId
          ? chat.isRunning
          : (catalog.getRunning(workspace.id, conversation.remoteId) ??
            saved?.running),
      createdAt:
        catalog.getCreatedAt(workspace.id, conversation.remoteId) ??
        conversation.createdAt ??
        saved?.createdAt,
      updatedAt:
        catalog.getUpdatedAt(workspace.id, conversation.remoteId) ??
        saved?.updatedAt,
    });
  }
  // Older catalog snapshots must not restore a successful deletion.
  const rawChats = [...mergedChats.values()].filter(
    (entry) => !deletedChatKeys.has(chatKey(entry.workspaceId, entry.id)),
  );
  const activeChatKey = chat.currentRemoteId
    ? chatKey(workspace.id, chat.currentRemoteId)
    : undefined;
  const currentChatTitle =
    visibleChatTitle(
      catalogStore.view().getTitle(workspace.id, chat.currentRemoteId ?? ""),
    ) ||
    visibleChatTitle(
      chat.conversations.find(
        (conversation) => conversation.remoteId === chat.currentRemoteId,
      )?.title,
    );
  const completionSignature = JSON.stringify([
    activeChatKey,
    !pluginsOpen,
    rawChats.map((entry) => [entry.workspaceId, entry.id, entry.running]),
  ]);
  useEffect(() => {
    onSyncChatCompletion(rawChats, activeChatKey, !pluginsOpen);
  }, [completionSignature, onSyncChatCompletion]);
  const allChats: WorkspaceChat[] = rawChats.map((entry) => ({
    ...entry,
    completed: completedChats.has(chatKey(entry.workspaceId, entry.id)),
  }));
  const recent = [...allChats].sort(compareChatsByActivity).slice(0, 30);
  const [settings, setSettings] = useState<ProviderSettings>({
    providers: [],
    activeProviderId: DEMO_PROVIDER_ID,
  });
  const [modelPending, setModelPending] = useState(false);
  const applySettings = (next: ProviderSettings) => {
    setSettings(next);
  };
  const selectModel = async (providerId: string, model: string) => {
    setModelPending(true);
    try {
      applySettings(
        await api<ProviderSettings>("/providers/selection", {
          method: "PUT",
          body: JSON.stringify({ providerId, model }),
        }),
      );
    } finally {
      setModelPending(false);
    }
  };
  const [settingsSection, setSettingsSection] = useState<
    "general" | "providers" | null
  >(null);
  const drawer = useSessionDrawer(
    drawerSessions,
    workspace.id,
    chat.currentId,
    chat.currentRemoteId,
  );
  const changesActive = drawer.open && drawer.activeTabId === "changes";
  const filesActive = drawer.open && drawer.activeTabId === "files";
  const [filesPreviewOpen, setFilesPreviewOpen] = useState(false);
  const [selectedChangesFolder, setSelectedChangesFolder] = useState<
    string | null
  >(null);
  const [changesRefreshSignal, setChangesRefreshSignal] = useState(0);
  const wasRunning = useRef(chat.isRunning);
  useEffect(() => {
    if (wasRunning.current && !chat.isRunning) {
      setChangesRefreshSignal((value) => value + 1);
    }
    wasRunning.current = chat.isRunning;
  }, [chat.isRunning]);
  const foldersKey = [
    workspace.path,
    ...(workspace.additionalPaths ?? []),
  ].join("\0");
  const gitChanges = useWorkspaceGitStatus(workspace.id, {
    active: changesActive,
    refreshSignal: changesRefreshSignal,
    foldersKey,
  });
  const handleOpenChanges = (folder?: string) => {
    if (folder) setSelectedChangesFolder(folder);
    drawer.showChanges();
  };
  const [renamingChat, setRenamingChat] = useState<WorkspaceChat>();
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState("");
  const requestRenameChat = (conversation: WorkspaceChat) => {
    setRenameError("");
    setRenamingChat(conversation);
  };
  const [deletingChat, setDeletingChat] = useState<WorkspaceChat>();
  const requestDeleteChat = (conversation: WorkspaceChat) => {
    setDeleteError("");
    setDeletingChat(conversation);
  };
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [connection, setConnection] = useState<
    "connecting" | "ready" | "error"
  >("connecting");
  const loadSettings = async () => {
    setConnection("connecting");
    try {
      applySettings(await api<ProviderSettings>("/providers"));
      setConnection("ready");
    } catch {
      setConnection("error");
    }
  };
  useEffect(() => {
    void loadSettings();
  }, []);
  const createChat = () => {
    setPluginsOpen(false);
    chat.createChat();
    dismissSidebarPreview();
  };

  return (
    <AssistantRuntimeProvider runtime={chat.runtime}>
      <div
        className={`app-shell [--chat-min-width:360px] [--sidebar-width:264px] relative flex h-dvh overflow-hidden bg-sidebar [&.sidebar-closed]:[--sidebar-width:0px] [@media_(min-width:_760px)]:[&_.browser-drawer]:max-w-[max(_280px,_calc(100%_-_var(--sidebar-width)_-_var(--chat-min-width))_)] ${sidebarOpen ? "sidebar-open [@media_(max-width:_759px)]:[&_.sidebar-overlay]:block [@media_(max-width:_759px)]:[&_.sidebar-overlay]:fixed [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[inset:0] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[background:var(--theme-backdrop,_#38302940)] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:z-[9]" : "sidebar-closed [html[data-desktop=macos]_&_.topbar]:pl-[calc(_var(--desktop-controls-width)_+_24px_)]"}`}
      >
        {sidebarOpen && (
          <button
            className={"sidebar-overlay hidden [-webkit-app-region:no-drag]"}
            aria-label={t("chat")}
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <CollapsibleSidebar
          ref={sidebar}
          expanded={sidebarOpen}
          onExpandedChange={setSidebarOpen}
        >
          <SidebarHeader
            expanded={sidebarOpen}
            onToggle={() => setSidebarOpen(!sidebarOpen)}
          />
          <button
            className={
              "new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[8px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)]"
            }
            onClick={createChat}
          >
            <SquarePen size={16} />
            {t("newChat")}
          </button>
          <button
            className={`new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[8px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)] plugins-button mt-[2px] [&.selected]:bg-accent-soft ${pluginsOpen ? "selected" : ""}`}
            onClick={() => {
              setPluginsOpen(true);
              dismissSidebarPreview();
            }}
          >
            <Puzzle size={16} />
            {t("plugins")}
          </button>
          <div className="sidebar-scroll flex-1 min-h-0 overflow-y-auto mt-[23px]">
            <WorkspacePicker
              workspaces={workspaces}
              onSelect={onSelect}
              onAdded={onAdded}
              chats={allChats}
              currentChatId={chat.currentRemoteId}
              onOpenChat={onOpenChat}
              onRenameChat={requestRenameChat}
              onDeleteChat={requestDeleteChat}
              onNewChat={onNewChat}
              onRenamed={onRenamed}
              onDeleted={onDeleted}
            />
            <SidebarSectionHeader
              section="recent"
              collapsed={recentCollapsed}
              onToggle={toggleRecent}
            />
            {catalogError && (
              <p
                className={
                  "sidebar-load-error text-muted text-[10px] mt-0 mr-[10px] mb-[8px] ml-[10px]"
                }
                role="status"
              >
                {t("projectChatsLoadFailed")}
              </p>
            )}
            <nav
              id="sidebar-recent-list"
              className={"chat-list [&[hidden]]:hidden"}
              hidden={recentCollapsed}
              aria-label={t("chats")}
            >
              {recent.map((conversation) => (
                <div
                  key={conversation.id}
                  className="chat-item group/chat-row flex rounded-[6px] mt-[1px] mr-0 mb-[1px] ml-0 text-ink hover:bg-nav-hover [&:has(:focus-visible)]:bg-nav-hover"
                  onContextMenu={(event) =>
                    recentContextMenu.open(event, conversation)
                  }
                >
                  <button
                    className={
                      "chat-select flex items-center gap-[9px] flex-1 min-w-0 pt-[6px] pr-[10px] pb-[6px] pl-[10px] bg-transparent text-left text-[length:var(--font-size-sidebar)] leading-[20px] [&_svg]:shrink-0 [&_span]:whitespace-nowrap [&_span]:overflow-hidden [&_span]:text-ellipsis"
                    }
                    onClick={() =>
                      onOpenChat(conversation.workspaceId, conversation.id)
                    }
                  >
                    <span>{conversation.title || t("newChat")}</span>
                  </button>
                  <ChatRowAction
                    running={conversation.running}
                    completed={conversation.completed}
                  />
                </div>
              ))}
            </nav>
            <ChatContextMenu
              menu={recentContextMenu.menu}
              onClose={recentContextMenu.close}
              onRename={requestRenameChat}
              onDelete={requestDeleteChat}
            />
          </div>
          <SettingsFooter
            onSettings={() => {
              setSettingsSection("general");
              dismissSidebarPreview();
            }}
          />
        </CollapsibleSidebar>
        <main
          className={
            "main-panel relative flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden rounded-l-[var(--content-radius)] [container-name:main-pane] [container-type:inline-size] [box-shadow:inset_1px_0_0_var(--border)] [background:var(--content-background)]"
          }
        >
          <WorkspaceOverviewTopbar
            projectName={workspace.name}
            onExpandSidebar={
              !sidebarOpen ? () => setSidebarOpen(true) : undefined
            }
            open={drawer.open}
            onToggle={drawer.show}
            changesSummary={
              gitChanges.status
                ? {
                    isRepo: gitChanges.status.isRepo,
                    files: gitChanges.status.summary.files,
                    additions: gitChanges.status.summary.additions,
                    deletions: gitChanges.status.summary.deletions,
                  }
                : undefined
            }
            changesFolders={gitChanges.status?.folders}
            onToggleChanges={handleOpenChanges}
            onOpenFiles={drawer.showFiles}
            onOverviewOpen={() => void gitChanges.refresh()}
            onOverviewHeightChange={setOverviewHeight}
            overviewOpen={overviewOpen}
            onOverviewOpenChange={onOverviewOpenChange}
            sessionId={chat.currentId}
            isRunning={chat.isRunning}
            title={pluginsOpen ? undefined : currentChatTitle}
            hideActions={pluginsOpen}
          />
          {chat.storageError && (
            <div
              className={
                "top-notice flex gap-[15px] items-center pt-[10px] pr-[33px] pb-[10px] pl-[33px] [background:var(--theme-warning-soft,_#f7f0e5)] [color:var(--theme-warning,_#a18c68)] text-[11px] [@media_(max-width:_759px)]:pt-[9px] [@media_(max-width:_759px)]:pr-[17px] [@media_(max-width:_759px)]:pb-[9px] [@media_(max-width:_759px)]:pl-[17px]"
              }
              role="alert"
            >
              {chat.storageError}
            </div>
          )}
          {connection === "error" && (
            <div
              className={
                "top-notice flex gap-[15px] items-center pt-[10px] pr-[33px] pb-[10px] pl-[33px] [background:var(--theme-warning-soft,_#f7f0e5)] [color:var(--theme-warning,_#a18c68)] text-[11px] [@media_(max-width:_759px)]:pt-[9px] [@media_(max-width:_759px)]:pr-[17px] [@media_(max-width:_759px)]:pb-[9px] [@media_(max-width:_759px)]:pl-[17px]"
              }
              role="alert"
            >
              {t("providerLoadFailed")}
              <button
                className={
                  "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                }
                onClick={() => void loadSettings()}
              >
                {t("retryConnection")}
              </button>
            </div>
          )}
          <div
            className={`workspace-chat-content flex flex-1 min-w-0 min-h-0 transition-[padding] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${overviewHeight !== null ? "pr-[276px] [@container_main-pane_(max-width:_635px)]:pr-0 [@container_main-pane_(max-width:_635px)]:pt-[var(--overview-space)]" : ""}`}
            style={
              overviewHeight === null
                ? undefined
                : ({
                    "--overview-space": `${overviewHeight + 12}px`,
                  } as CSSProperties)
            }
          >
            {pluginsOpen ? (
              <Plugins />
            ) : (
              <ChatThread
                onOpenLink={drawer.addTab}
                queueActions={chat.queueActions}
                settings={settings}
                onSelectModel={selectModel}
                modelPending={modelPending}
                ensureThread={chat.ensureThread}
              />
            )}
          </div>
        </main>
        <BrowserDrawer
          key={chat.currentId}
          context={{
            workspace: workspace.path,
            threadId: chat.currentRemoteId || null,
          }}
          tabStatesRef={drawer.tabStatesRef}
          onRestoreLayout={drawer.restoreLayout}
          open={drawer.open}
          tabs={drawer.tabs}
          activeTabId={drawer.activeTabId}
          onSelectTab={drawer.selectTab}
          onNewTab={drawer.addTab}
          onCloseTab={drawer.closeTab}
          onOpenFiles={drawer.showFiles}
          onOpenChanges={() => handleOpenChanges()}
          onClose={drawer.hide}
          compactWidth={filesActive && !filesPreviewOpen}
          changesCount={
            gitChanges.status?.isRepo ? gitChanges.status.summary.files : 0
          }
          filesContent={
            <FilesPanel
              active={filesActive}
              workspaceId={workspace.id}
              primaryFolder={workspace.path}
              additionalPaths={workspace.additionalPaths}
              onPreviewOpenChange={setFilesPreviewOpen}
              onOpenLink={drawer.addTab}
            />
          }
          changesContent={
            <ChangesPanel
              active={changesActive}
              workspaceId={workspace.id}
              status={gitChanges.status}
              selectedFolder={selectedChangesFolder}
              onSelectFolder={setSelectedChangesFolder}
              loading={gitChanges.loading}
              error={gitChanges.error}
              revision={gitChanges.revision}
              onRefresh={() => void gitChanges.refresh()}
              onFocusChat={() => setPluginsOpen(false)}
            />
          }
        />
      </div>
      {settingsSection && (
        <Settings
          initialSection={settingsSection}
          settings={settings}
          onChange={applySettings}
          onClose={() => setSettingsSection(null)}
        />
      )}
      <RenameChatDialog
        chat={renamingChat}
        pending={renamePending}
        error={renameError}
        onCancel={() => setRenamingChat(undefined)}
        onConfirm={async (title) => {
          if (!renamingChat || renamePending) return;
          const target = renamingChat;
          setRenamePending(true);
          setRenameError("");
          try {
            await workspaceApi(
              target.workspaceId,
              `/pi/threads/${encodeURIComponent(target.id)}`,
              {
                method: "PATCH",
                body: JSON.stringify({ title }),
              },
            );
            catalogStore.renameThread(target.workspaceId, target.id, title);
            setRenamingChat(undefined);
          } catch {
            setRenameError(t("renameChatFailed"));
          } finally {
            setRenamePending(false);
          }
        }}
      />
      <ConfirmDialog
        open={Boolean(deletingChat)}
        title={t("deleteChatTitle")}
        description={`${t("deleteChatDescription")}“${deletingChat?.title || t("newChat")}”`}
        confirmLabel={t("delete")}
        pending={deletePending}
        error={deleteError}
        onCancel={() => setDeletingChat(undefined)}
        onConfirm={async () => {
          if (!deletingChat || deletePending) return;
          const target = deletingChat;
          const wasActive =
            target.workspaceId === workspace.id &&
            target.id === chat.currentRemoteId;
          setDeletePending(true);
          setDeleteError("");
          try {
            const item =
              target.workspaceId === workspace.id
                ? chat.conversations.find(
                    (entry) => entry.remoteId === target.id,
                  )
                : undefined;
            if (item) {
              await chat.deleteChat(item.id);
            } else {
              await workspaceApi(
                target.workspaceId,
                `/pi/threads/${encodeURIComponent(target.id)}`,
                { method: "DELETE" },
              );
            }
            catalogStore.removeThread(target.workspaceId, target.id);
            onForgetChat(target.workspaceId, target.id);
            try {
              const key = `grimoire.pi.activeThread.${target.workspaceId}`;
              if (localStorage.getItem(key) === target.id)
                localStorage.removeItem(key);
            } catch {}
            if (wasActive) {
              setPluginsOpen(false);
              await chat.runtime.threads.switchToNewThread();
            }
            setDeletingChat(undefined);
          } catch {
            setDeleteError(t("deleteChatFailed"));
          } finally {
            setDeletePending(false);
          }
        }}
      />
    </AssistantRuntimeProvider>
  );
}

function WorkspaceOverviewTopbar(
  props: Omit<ComponentProps<typeof BrowserTopbar>, "metrics">,
) {
  const metrics = usePiMetrics();
  return <BrowserTopbar {...props} metrics={metrics} />;
}

function SidebarTitlebar() {
  return (
    <div
      aria-hidden="true"
      className="sidebar-titlebar absolute top-0 left-0 right-0 h-[48px] min-w-[var(--desktop-controls-width)] hidden [html[data-desktop=macos]_&]:block [-webkit-app-region:drag] select-none"
    />
  );
}

function SidebarHeader({
  expanded,
  onToggle,
}: {
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <SidebarTitlebar />
      <div className="brand [html[data-desktop=macos]_&]:[-webkit-app-region:drag] [html[data-desktop=macos]_&]:select-none flex items-center gap-[10px] px-[8px] pb-[27px] [&_strong]:flex [&_strong]:items-center [&_strong]:whitespace-nowrap [&_strong]:text-[23px] [&_strong]:font-semibold [&_strong]:tracking-[-0.8px]">
        <GrimoireMark small />
        <strong>Grimoire</strong>
        <button
          type="button"
          className="collapse-sidebar icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent text-text hover:bg-nav-hover hover:text-ink ml-auto [-webkit-app-region:no-drag] [html[data-desktop=macos]_&]:fixed [html[data-desktop=macos]_&]:top-[6px] [html[data-desktop=macos]_&]:left-[84px] [html[data-desktop=macos]_&]:z-[20] [html[data-desktop=macos]_&]:w-[36px] [html[data-desktop=macos]_&]:h-[36px] [html[data-desktop=macos]_&]:m-0"
          aria-label={t(expanded ? "collapseSidebar" : "expandSidebar")}
          title={t(expanded ? "collapseSidebar" : "expandSidebar")}
          onClick={onToggle}
        >
          {expanded ? (
            <PanelLeftClose size={17} />
          ) : (
            <PanelLeftOpen size={17} />
          )}
        </button>
      </div>
    </>
  );
}

function EmptyProjects({
  onAdded,
}: {
  onAdded: (workspace: Workspace) => void;
}) {
  const { t } = useI18n();
  const [openSignal, setOpenSignal] = useState(0);
  const sidebar = useRef<CollapsibleSidebarHandle>(null);
  const [sidebarOpen, setSidebarOpen] = useState(window.innerWidth >= 760);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [recentCollapsed, toggleRecent] = useSectionCollapsed("recent");
  const [settings, setSettings] = useState<ProviderSettings>({
    providers: [],
    activeProviderId: DEMO_PROVIDER_ID,
  });
  useEffect(() => {
    void api<ProviderSettings>("/providers")
      .then(setSettings)
      .catch(() => {});
  }, []);
  const add = () => {
    setSidebarOpen(true);
    setOpenSignal((value) => value + 1);
  };
  return (
    <div
      className={`app-shell [--chat-min-width:360px] [--sidebar-width:264px] relative flex h-dvh overflow-hidden bg-sidebar [&.sidebar-closed]:[--sidebar-width:0px] [@media_(min-width:_760px)]:[&_.browser-drawer]:max-w-[max(_280px,_calc(100%_-_var(--sidebar-width)_-_var(--chat-min-width))_)] ${sidebarOpen ? "sidebar-open [@media_(max-width:_759px)]:[&_.sidebar-overlay]:block [@media_(max-width:_759px)]:[&_.sidebar-overlay]:fixed [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[inset:0] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[background:var(--theme-backdrop,_#38302940)] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:z-[9]" : "sidebar-closed [html[data-desktop=macos]_&_.topbar]:pl-[calc(_var(--desktop-controls-width)_+_24px_)]"}`}
    >
      {sidebarOpen && (
        <button
          className={"sidebar-overlay hidden [-webkit-app-region:no-drag]"}
          aria-label={t("chat")}
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <CollapsibleSidebar
        ref={sidebar}
        expanded={sidebarOpen}
        onExpandedChange={setSidebarOpen}
      >
        <SidebarHeader
          expanded={sidebarOpen}
          onToggle={() => setSidebarOpen(!sidebarOpen)}
        />
        <button
          className={
            "new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[8px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)]"
          }
          onClick={add}
        >
          <SquarePen size={16} />
          {t("newChat")}
        </button>
        <button
          className={
            "new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[8px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)] plugins-button mt-[2px] [&.selected]:bg-accent-soft"
          }
          onClick={() => {
            setPluginsOpen(true);
            sidebar.current?.dismissPreview();
          }}
        >
          <Puzzle size={16} />
          {t("plugins")}
        </button>
        <div className="sidebar-scroll flex-1 min-h-0 overflow-y-auto mt-[23px]">
          <WorkspacePicker
            workspaces={[]}
            chats={[]}
            currentChatId=""
            onSelect={() => {}}
            onOpenChat={() => {}}
            onDeleteChat={() => {}}
            onNewChat={add}
            onRenamed={() => {}}
            onDeleted={() => {}}
            onAdded={onAdded}
            openSignal={openSignal}
          />
          <SidebarSectionHeader
            section="recent"
            collapsed={recentCollapsed}
            onToggle={toggleRecent}
          />
        </div>
        <SettingsFooter
          onSettings={() => {
            setSettingsOpen(true);
            sidebar.current?.dismissPreview();
          }}
        />
      </CollapsibleSidebar>
      <main
        className={
          "main-panel relative flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden rounded-l-[var(--content-radius)] [box-shadow:inset_1px_0_0_var(--border)] [background:var(--content-background)]"
        }
      >
        <BrowserTopbar
          onExpandSidebar={
            !sidebarOpen ? () => setSidebarOpen(true) : undefined
          }
          open={browserOpen}
          onToggle={() => setBrowserOpen((current) => !current)}
          hideActions={pluginsOpen}
        />
        {pluginsOpen ? (
          <Plugins />
        ) : (
          <div
            className={
              "empty-projects mt-auto mr-auto mb-auto ml-auto flex flex-col items-center gap-[17px] text-center pt-[30px] pr-[30px] pb-[30px] pl-[30px] [&_h1]:mt-[8px] [&_h1]:mr-0 [&_h1]:mb-0 [&_h1]:ml-0 [&_h1]:font-medium [&_h1]:text-[26px] [&_h1]:text-ink [&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-[10px] [&_p]:ml-0 [&_p]:text-muted [&_p]:text-[13px]"
            }
          >
            <h1>{t("noProjects")}</h1>

            <button
              className={
                "workspace-add-confirm flex justify-center items-center gap-[6px] pt-[10px] pr-[16px] pb-[10px] pl-[16px] rounded-[8px] bg-accent text-surface text-[12px]"
              }
              onClick={add}
            >
              {t("addProject")}
            </button>
          </div>
        )}
      </main>
      <BrowserDrawer open={browserOpen} onClose={() => setBrowserOpen(false)} />
      {settingsOpen && (
        <Settings
          initialSection="general"
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
