import { useEffect, useState } from "react";
import { useScrollbarActivity } from "./shared/ui/use-scrollbar-activity";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import {
  Folder,
  Puzzle,
  PanelLeftClose,
  PanelLeftOpen,
  SquarePen,
  Settings2,
} from "lucide-react";
import { DEMO_PROVIDER_ID, type ProviderSettings } from "@grimoire/core";
import { api } from "./shared/api/api";
import { useI18n } from "./i18n/i18n";
import { Settings } from "./settings/settings";
import { SettingsFooter, UpdateButton } from "./desktop/desktop-updates";
import { Plugins } from "./integrations/plugins";
import { ChatThread, GrimoireMark } from "./chat/thread";
import { useGrimoireChat } from "./chat/use-chat";
import { ChatRowAction } from "./workspaces/chat-row-action";
import { ConfirmDialog } from "./shared/ui/confirm-dialog";
import { BrowserDrawer, BrowserTopbar } from "./browser/browser-drawer";
import { WorkspaceContext } from "./workspaces/context";
import {
  useSectionCollapsed,
  SidebarSectionHeader,
  WorkspacePicker,
} from "./workspaces/workspace";
import { workspaceApi } from "./workspaces/api";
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
  const [target, setTarget] = useState<{
    workspaceId: string;
    threadId?: string;
  }>();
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
  const added = (entry: Workspace) => {
    setWorkspaces((previous) =>
      previous.some((workspace) => workspace.id === entry.id)
        ? previous
        : [...previous, entry],
    );
    select(entry.id);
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
        workspace={workspace}
        workspaces={workspaces}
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
      />
    </WorkspaceContext.Provider>
  );
}

function WorkspaceApp({
  workspace,
  workspaces,
  onSelect,
  onAdded,
  target,
  onOpenChat,
  onNewChat,
  onRenamed,
  onDeleted,
}: {
  workspace: Workspace;
  workspaces: Workspace[];
  onSelect: (id: string) => void;
  onAdded: (workspace: Workspace) => void;
  target?: { workspaceId: string; threadId?: string };
  onOpenChat: (workspaceId: string, threadId: string) => void;
  onNewChat: (workspaceId: string) => void;
  onRenamed: (workspace: Workspace) => void;
  onDeleted: (workspaceId: string) => void;
}) {
  const { t } = useI18n();
  const chat = useGrimoireChat(workspace.id, workspace.path);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [recentCollapsed, toggleRecent] = useSectionCollapsed("recent");
  useEffect(() => {
    if (target?.workspaceId === workspace.id) {
      setPluginsOpen(false);
      if (target.threadId) chat.selectChat(target.threadId);
      else chat.createChat();
    }
  }, [target, workspace.id]);
  const [catalog, setCatalog] = useState<WorkspaceChat[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const chatVersion = JSON.stringify(
    chat.conversations.map((conversation) => [
      conversation.remoteId,
      conversation.title,
    ]),
  );
  useEffect(() => {
    const controller = new AbortController();
    const loadCatalog = () =>
      Promise.allSettled(
        workspaces.map(async (entry) => {
          const threads = await workspaceApi<
            Array<{
              id: string;
              title?: string;
              updatedAt?: string;
              status?: string;
            }>
          >(entry.id, "/pi/threads", { signal: controller.signal });
          return threads.map((thread) => ({
            id: thread.id,
            title: thread.title || "",
            updatedAt: thread.updatedAt,
            running: thread.status === "running",
            workspaceId: entry.id,
          }));
        }),
      ).then((results) => {
        if (controller.signal.aborted) return;
        setCatalogError(results.some((result) => result.status === "rejected"));
        setCatalog((previous) => {
          const next = [...previous];
          for (const [index, result] of results.entries())
            if (result.status === "fulfilled") {
              for (let i = next.length - 1; i >= 0; i--)
                if (next[i]!.workspaceId === workspaces[index]!.id)
                  next.splice(i, 1);
              next.push(...result.value);
            }
          return next;
        });
      });
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      await loadCatalog();
      if (!controller.signal.aborted) timer = setTimeout(refresh, 3000);
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [workspaces, workspace.id, chatVersion, catalogRevision]);
  const allChats: WorkspaceChat[] = [
    ...catalog.filter(
      (conversation) =>
        conversation.workspaceId !== workspace.id &&
        workspaces.some((entry) => entry.id === conversation.workspaceId),
    ),
    ...chat.conversations.map((conversation) => ({
      id: conversation.remoteId,
      title: conversation.title,
      workspaceId: workspace.id,
      running:
        conversation.remoteId === chat.currentRemoteId
          ? chat.isRunning
          : catalog.find(
              (entry) =>
                entry.workspaceId === workspace.id &&
                entry.id === conversation.remoteId,
            )?.running,
      updatedAt:
        catalog.find((entry) => entry.id === conversation.remoteId)
          ?.updatedAt ?? new Date().toISOString(),
    })),
  ];
  const recent = [...allChats]
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
    .slice(0, 30);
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
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [browserOpen, setBrowserOpen] = useState(false);
  useEffect(
    () => window.grimoireDesktop?.browser.onOpen(() => setBrowserOpen(true)),
    [],
  );
  useEffect(() => {
    void window.grimoireDesktop?.browser
      .command({
        action: "bind",
        context: {
          workspace: workspace.path,
          threadId: chat.currentRemoteId || null,
        },
      })
      .catch(() => {});
  }, [workspace.path, chat.currentRemoteId]);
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
  const isDemo = settings.activeProviderId === DEMO_PROVIDER_ID;
  const createChat = () => {
    setPluginsOpen(false);
    chat.createChat();
    if (window.innerWidth < 760) setSidebarOpen(false);
  };

  return (
    <AssistantRuntimeProvider runtime={chat.runtime}>
      <div
        className={`app-shell [--chat-min-width:360px] [--sidebar-width:264px] relative flex h-dvh overflow-hidden [&.sidebar-closed]:[--sidebar-width:var(--desktop-rail-width,_64px)] [@media_(min-width:_760px)]:[&_.browser-drawer]:max-w-[max(_280px,_calc(100%_-_var(--sidebar-width)_-_var(--chat-min-width))_)] ${sidebarOpen ? "sidebar-open [@media_(max-width:_759px)]:[&_.sidebar-overlay]:block [@media_(max-width:_759px)]:[&_.sidebar-overlay]:fixed [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[inset:0] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[background:var(--theme-backdrop,_#38302940)] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:z-[9]" : "sidebar-closed [&_.sidebar]:hidden [html[data-desktop=macos]_&_.topbar]:[-webkit-app-region:no-drag] [html[data-desktop=macos]_&_.topbar]:pl-[calc(_var(--desktop-controls-width)_-_var(--desktop-rail-width)_+_24px_)] [html[data-desktop=macos]_&_.topbar-drag]:[-webkit-app-region:drag] [html[data-desktop=macos]_&_.topbar-drag]:[align-self:stretch] [html[data-desktop=macos]_&_.topbar-drag]:flex-1"}`}
      >
        {!sidebarOpen && (
          <SidebarRail
            onExpand={() => setSidebarOpen(true)}
            onNewChat={createChat}
            onSettings={() => setSettingsSection("general")}
            onPlugins={() => setPluginsOpen(true)}
          />
        )}
        {sidebarOpen && (
          <button
            className={"sidebar-overlay hidden"}
            aria-label={t("chat")}
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <aside
          className={
            "sidebar relative flex flex-col w-[264px] shrink-0 bg-sidebar pt-[29px] pr-[18px] pb-[15px] pl-[18px] [border-right:1px_solid_var(--border)] [html[data-desktop=macos]_&]:pt-[52px] [@media_(max-width:_1000px)]:w-[228px] [@media_(max-width:_1000px)]:pl-[13px] [@media_(max-width:_1000px)]:pr-[13px] [@media_(max-width:_759px)]:fixed [@media_(max-width:_759px)]:left-0 [@media_(max-width:_759px)]:top-0 [@media_(max-width:_759px)]:bottom-0 [@media_(max-width:_759px)]:z-[10] [@media_(max-width:_759px)]:w-[250px] [@media_(max-width:_759px)]:[box-shadow:10px_0_40px_var(--theme-shadow,_#372f2810)]"
          }
        >
          <SidebarTitlebar />
          <div
            className={
              "brand [html[data-desktop=macos]_&]:[-webkit-app-region:drag] [html[data-desktop=macos]_&]:select-none flex items-center gap-[10px] pt-0 pr-[8px] pb-[27px] pl-[8px] [&_strong]:flex [&_strong]:items-center [&_strong]:whitespace-nowrap [&_strong]:text-[23px] [&_strong]:[font-weight:650] [&_strong]:[letter-spacing:-0.8px] [&_strong_span]:text-[8px] [&_strong_span]:[font-weight:450] [&_strong_span]:[letter-spacing:1px] [&_strong_span]:[border-left:1px_solid_var(--theme-border,_#dbd0c6)] [&_strong_span]:pl-[9px] [&_strong_span]:ml-[9px] [&_strong_span]:[color:var(--theme-muted,_#968372)] [@media_(max-width:_1000px)]:[&_strong_span]:hidden"
            }
          >
            <GrimoireMark small />
            <strong>Grimoire</strong>
            <button
              className={
                "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] collapse-sidebar [html[data-desktop=macos]_&]:fixed [html[data-desktop=macos]_&]:inline-flex [html[data-desktop=macos]_&]:top-[6px] [html[data-desktop=macos]_&]:left-[84px] [html[data-desktop=macos]_&]:z-[20] [html[data-desktop=macos]_&]:w-[36px] [html[data-desktop=macos]_&]:h-[36px] [html[data-desktop=macos]_&]:mt-0 [html[data-desktop=macos]_&]:mr-0 [html[data-desktop=macos]_&]:mb-0 [html[data-desktop=macos]_&]:ml-0 ml-auto"
              }
              aria-label={t("collapseSidebar")}
              title={t("collapseSidebar")}
              onClick={() => setSidebarOpen(false)}
            >
              <PanelLeftClose size={17} />
            </button>
          </div>
          <button
            className={
              "new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[7px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)]"
            }
            onClick={createChat}
          >
            <SquarePen size={16} />
            {t("newChat")}
          </button>
          <button
            className={`new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[7px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)] plugins-button mt-[2px] [&.selected]:bg-accent-soft ${pluginsOpen ? "selected" : ""}`}
            onClick={() => setPluginsOpen(true)}
          >
            <Puzzle size={16} />
            {t("plugins")}
          </button>
          <WorkspacePicker
            workspaces={workspaces}
            onSelect={onSelect}
            onAdded={onAdded}
            chats={allChats}
            currentChatId={chat.currentRemoteId}
            onOpenChat={onOpenChat}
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
            className={
              "chat-list flex-1 overflow-y-auto min-h-0 [&[hidden]]:hidden"
            }
            hidden={recentCollapsed}
            aria-label={t("chats")}
          >
            {recent.map((conversation) => (
              <div
                key={conversation.id}
                className="chat-item group/chat-row flex rounded-[6px] mt-[1px] mr-0 mb-[1px] ml-0 text-ink hover:bg-accent-soft [&:has(:focus-visible)]:bg-accent-soft"
              >
                <button
                  className={
                    "chat-select flex items-center gap-[9px] flex-1 min-w-0 pt-[6px] pr-[10px] pb-[6px] pl-[10px] bg-transparent text-left text-[length:var(--font-size-sidebar)] leading-[20px] [&_svg]:shrink-0 [&_span]:whitespace-nowrap [&_span]:overflow-hidden [&_span]:text-ellipsis"
                  }
                  onClick={() => {
                    onOpenChat(conversation.workspaceId, conversation.id);
                    if (window.innerWidth < 760) setSidebarOpen(false);
                  }}
                >
                  <span>{conversation.title || t("newChat")}</span>
                </button>
                <ChatRowAction
                  running={conversation.running}
                  title={conversation.title || t("newChat")}
                  onDelete={() => requestDeleteChat(conversation)}
                />
              </div>
            ))}
          </nav>
          <SettingsFooter onSettings={() => setSettingsSection("general")} />
        </aside>
        <main
          className={
            "main-panel flex flex-col flex-1 min-w-0 [background:radial-gradient(_ellipse_at_50%_35%,_var(--theme-main-glow,_#fffdf9)_0%,_var(--canvas)_75%_)]"
          }
        >
          <BrowserTopbar
            open={browserOpen}
            onToggle={() => setBrowserOpen((current) => !current)}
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
          {pluginsOpen ? (
            <Plugins />
          ) : (
            <ChatThread
              isDemo={isDemo}
              settings={settings}
              onSelectModel={selectModel}
              modelPending={modelPending}
              onConfigureModel={() => setSettingsSection("providers")}
              ensureThread={chat.ensureThread}
            />
          )}
        </main>
        <BrowserDrawer
          open={browserOpen}
          onClose={() => setBrowserOpen(false)}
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
            if (target.workspaceId === workspace.id) {
              const item = chat.conversations.find(
                (entry) => entry.remoteId === target.id,
              );
              if (!item) throw new Error("Chat is not available");
              await chat.deleteChat(item.id);
            } else {
              await workspaceApi(
                target.workspaceId,
                `/pi/threads/${encodeURIComponent(target.id)}`,
                { method: "DELETE" },
              );
            }
            setCatalog((previous) =>
              previous.filter(
                (entry) =>
                  entry.workspaceId !== target.workspaceId ||
                  entry.id !== target.id,
              ),
            );
            setCatalogRevision((revision) => revision + 1);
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

function SidebarTitlebar() {
  return (
    <div
      aria-hidden="true"
      className="sidebar-titlebar absolute top-0 left-0 right-0 h-[48px] min-w-[var(--desktop-controls-width)] hidden [html[data-desktop=macos]_&]:block [-webkit-app-region:drag] select-none"
    />
  );
}

function SidebarRail({
  onExpand,
  onNewChat,
  onSettings,
  onPlugins,
}: {
  onExpand: () => void;
  onNewChat: () => void;
  onSettings: () => void;
  onPlugins?: () => void;
}) {
  const { t } = useI18n();
  return (
    <aside
      className={
        "sidebar-rail relative flex flex-col items-center gap-[10px] w-[64px] shrink-0 pt-[23px] pr-[8px] pb-[15px] pl-[8px] bg-sidebar [border-right:1px_solid_var(--border)] [&_.icon-button]:w-[40px] [&_.icon-button]:h-[40px] [&_.icon-button]:rounded-[9px] [&_.rail-settings]:mt-auto [html[data-desktop=macos]_&]:pt-[52px] [html[data-desktop=macos]_&]:w-[var(--desktop-rail-width)] [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:fixed [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:inline-flex [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:top-[6px] [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:left-[84px] [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:z-[20] [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:w-[36px] [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:h-[36px] [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:mt-0 [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:mr-0 [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:mb-0 [html[data-desktop=macos]_&_.desktop-sidebar-toggle]:ml-0 [html[data-desktop=macos]_&_.rail-brand_.grimoire-mark]:inline-flex [html[data-desktop=macos]_&_.rail-brand_.rail-expand-icon]:hidden"
      }
      aria-label={t("sidebarActions")}
    >
      <SidebarTitlebar />
      <button
        type="button"
        className={
          "icon-button items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] desktop-sidebar-toggle hidden"
        }
        aria-label={t("expandSidebar")}
        title={t("expandSidebar")}
        onClick={onExpand}
      >
        <PanelLeftOpen size={18} />
      </button>
      <button
        type="button"
        className={
          "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] rail-brand mb-[19px] [&_.rail-expand-icon]:hidden [&:hover_.grimoire-mark]:hidden [&:focus-visible_.grimoire-mark]:hidden [&:hover_.rail-expand-icon]:block [&:focus-visible_.rail-expand-icon]:block"
        }
        aria-label={t("expandSidebar")}
        title={t("expandSidebar")}
        onClick={onExpand}
      >
        <GrimoireMark small />
        <PanelLeftOpen size={20} className="rail-expand-icon" />
      </button>
      <button
        type="button"
        className={
          "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
        }
        aria-label={t("newChat")}
        title={t("newChat")}
        onClick={onNewChat}
      >
        <SquarePen size={19} />
      </button>
      {onPlugins && (
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
          }
          aria-label={t("plugins")}
          title={t("plugins")}
          onClick={onPlugins}
        >
          <Puzzle size={19} />
        </button>
      )}
      <button
        type="button"
        className={
          "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
        }
        aria-label={t("projects")}
        title={t("projects")}
        onClick={onExpand}
      >
        <Folder size={19} />
      </button>
      <div
        className={
          "rail-footer mt-auto flex flex-col gap-[6px] [&_.icon-button]:relative [&_.update-available:hover]:[background:var(--theme-update-hover,_#783f2d)]"
        }
      >
        <UpdateButton compact />
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] rail-settings"
          }
          aria-label={t("settings")}
          title={t("settings")}
          onClick={onSettings}
        >
          <Settings2 size={19} />
        </button>
      </div>
    </aside>
  );
}

function EmptyProjects({
  onAdded,
}: {
  onAdded: (workspace: Workspace) => void;
}) {
  const { t } = useI18n();
  const [openSignal, setOpenSignal] = useState(0);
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
      className={`app-shell [--chat-min-width:360px] [--sidebar-width:264px] relative flex h-dvh overflow-hidden [&.sidebar-closed]:[--sidebar-width:var(--desktop-rail-width,_64px)] [@media_(min-width:_760px)]:[&_.browser-drawer]:max-w-[max(_280px,_calc(100%_-_var(--sidebar-width)_-_var(--chat-min-width))_)] ${sidebarOpen ? "sidebar-open [@media_(max-width:_759px)]:[&_.sidebar-overlay]:block [@media_(max-width:_759px)]:[&_.sidebar-overlay]:fixed [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[inset:0] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:[background:var(--theme-backdrop,_#38302940)] [@media_(max-width:_759px)]:[&_.sidebar-overlay]:z-[9]" : "sidebar-closed [&_.sidebar]:hidden [html[data-desktop=macos]_&_.topbar]:[-webkit-app-region:no-drag] [html[data-desktop=macos]_&_.topbar]:pl-[calc(_var(--desktop-controls-width)_-_var(--desktop-rail-width)_+_24px_)] [html[data-desktop=macos]_&_.topbar-drag]:[-webkit-app-region:drag] [html[data-desktop=macos]_&_.topbar-drag]:[align-self:stretch] [html[data-desktop=macos]_&_.topbar-drag]:flex-1"}`}
    >
      {!sidebarOpen && (
        <SidebarRail
          onExpand={() => setSidebarOpen(true)}
          onNewChat={add}
          onSettings={() => setSettingsOpen(true)}
          onPlugins={() => setPluginsOpen(true)}
        />
      )}
      {sidebarOpen && (
        <button
          className={"sidebar-overlay hidden"}
          aria-label={t("chat")}
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className={
          "sidebar relative flex flex-col w-[264px] shrink-0 bg-sidebar pt-[29px] pr-[18px] pb-[15px] pl-[18px] [border-right:1px_solid_var(--border)] [html[data-desktop=macos]_&]:pt-[52px] [@media_(max-width:_1000px)]:w-[228px] [@media_(max-width:_1000px)]:pl-[13px] [@media_(max-width:_1000px)]:pr-[13px] [@media_(max-width:_759px)]:fixed [@media_(max-width:_759px)]:left-0 [@media_(max-width:_759px)]:top-0 [@media_(max-width:_759px)]:bottom-0 [@media_(max-width:_759px)]:z-[10] [@media_(max-width:_759px)]:w-[250px] [@media_(max-width:_759px)]:[box-shadow:10px_0_40px_var(--theme-shadow,_#372f2810)]"
        }
      >
        <SidebarTitlebar />
        <div
          className={
            "brand [html[data-desktop=macos]_&]:[-webkit-app-region:drag] [html[data-desktop=macos]_&]:select-none flex items-center gap-[10px] pt-0 pr-[8px] pb-[27px] pl-[8px] [&_strong]:flex [&_strong]:items-center [&_strong]:whitespace-nowrap [&_strong]:text-[23px] [&_strong]:[font-weight:650] [&_strong]:[letter-spacing:-0.8px] [&_strong_span]:text-[8px] [&_strong_span]:[font-weight:450] [&_strong_span]:[letter-spacing:1px] [&_strong_span]:[border-left:1px_solid_var(--theme-border,_#dbd0c6)] [&_strong_span]:pl-[9px] [&_strong_span]:ml-[9px] [&_strong_span]:[color:var(--theme-muted,_#968372)] [@media_(max-width:_1000px)]:[&_strong_span]:hidden"
          }
        >
          <GrimoireMark small />
          <strong>Grimoire</strong>
          <button
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] collapse-sidebar [html[data-desktop=macos]_&]:fixed [html[data-desktop=macos]_&]:inline-flex [html[data-desktop=macos]_&]:top-[6px] [html[data-desktop=macos]_&]:left-[84px] [html[data-desktop=macos]_&]:z-[20] [html[data-desktop=macos]_&]:w-[36px] [html[data-desktop=macos]_&]:h-[36px] [html[data-desktop=macos]_&]:mt-0 [html[data-desktop=macos]_&]:mr-0 [html[data-desktop=macos]_&]:mb-0 [html[data-desktop=macos]_&]:ml-0 ml-auto"
            }
            aria-label={t("collapseSidebar")}
            title={t("collapseSidebar")}
            onClick={() => setSidebarOpen(false)}
          >
            <PanelLeftClose size={17} />
          </button>
        </div>
        <button
          className={
            "new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[7px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)]"
          }
          onClick={add}
        >
          <SquarePen size={16} />
          {t("newChat")}
        </button>
        <button
          className={
            "new-chat-button flex items-center gap-[10px] bg-transparent text-ink rounded-[7px] pt-[10px] pr-[11px] pb-[10px] pl-[11px] text-[13px] text-left [&:hover]:[background:var(--theme-hover,_#ebe4db)] [&_kbd]:ml-auto [&_kbd]:[font-family:inherit] [&_kbd]:text-[15px] [&_kbd]:font-normal [&_kbd]:[color:var(--theme-muted,_#d8cdc3)] plugins-button mt-[2px] [&.selected]:bg-accent-soft"
          }
          onClick={() => setPluginsOpen(true)}
        >
          <Puzzle size={16} />
          {t("plugins")}
        </button>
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
        <SettingsFooter onSettings={() => setSettingsOpen(true)} />
      </aside>
      <main
        className={
          "main-panel flex flex-col flex-1 min-w-0 [background:radial-gradient(_ellipse_at_50%_35%,_var(--theme-main-glow,_#fffdf9)_0%,_var(--canvas)_75%_)]"
        }
      >
        <BrowserTopbar
          open={browserOpen}
          onToggle={() => setBrowserOpen((current) => !current)}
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
