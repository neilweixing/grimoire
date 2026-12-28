import type {
  BrowserLayout,
  BrowserState,
  BrowserCommand,
  WorkspaceGitFolderStatus,
} from "@grimoire/core";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  FolderTree,
  GitCompareArrows,
  Globe,
  LoaderCircle,
  PanelRightClose,
  PanelRightOpen,
  PanelLeftOpen,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/i18n";
import type { PiMetrics } from "../chat/metrics/pi-metrics";
import { OverviewPanel } from "./overview-panel";
import { normalizeBrowserUrl } from "./browser-url";

export type WorkbenchTab =
  | { id: "files"; kind: "files" }
  | { id: "changes"; kind: "changes" }
  | { id: string; kind: "browser"; initialUrl?: string };

const empty: BrowserState = {
  url: "",
  title: "",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: false,
  errorCode: "",
  ignoreCertificateErrors: false,
};

export type ChangesSummary = {
  isRepo: boolean;
  files: number;
  additions: number;
  deletions: number;
};

export function BrowserTopbar({
  projectName,
  open,
  onToggle,
  changesSummary,
  changesFolders,
  metrics,
  onToggleChanges,
  onOpenFiles,
  onOverviewOpen,
  onOverviewHeightChange,
  overviewOpen,
  onOverviewOpenChange,
  onExpandSidebar,
  sessionId,
  isRunning = false,
  title,
  hideActions = false,
}: {
  projectName?: string;
  open: boolean;
  onToggle(): void;
  changesSummary?: ChangesSummary;
  changesFolders?: readonly WorkspaceGitFolderStatus[];
  metrics?: PiMetrics;
  onToggleChanges?: (folder?: string) => void;
  onOpenFiles?: () => void;
  onOverviewOpen?: () => void;
  onOverviewHeightChange?: (height: number | null) => void;
  overviewOpen?: boolean;
  onOverviewOpenChange?: (open: boolean) => void;
  onExpandSidebar?: () => void;
  sessionId?: string;
  isRunning?: boolean;
  title?: string;
  hideActions?: boolean;
}) {
  const { t } = useI18n();
  const [localOverviewOpen, setLocalOverviewOpen] = useState(false);
  return (
    <header
      className={
        "topbar [html[data-desktop=macos]_&]:[-webkit-app-region:drag] [html[data-desktop=macos]_&]:select-none h-[48px] shrink-0 flex items-center justify-between pt-0 pr-[20px] pb-0 pl-[20px] gap-[10px] [@media_(max-width:_1000px)]:pt-0 [@media_(max-width:_1000px)]:pr-[23px] [@media_(max-width:_1000px)]:pb-0 [@media_(max-width:_1000px)]:pl-[23px] [@media_(max-width:_759px)]:h-[48px] [@media_(max-width:_759px)]:pt-0 [@media_(max-width:_759px)]:pr-[17px] [@media_(max-width:_759px)]:pb-0 [@media_(max-width:_759px)]:pl-[17px]"
      }
    >
      <div className="topbar-drag flex flex-1 [align-self:stretch] min-w-0 items-center">
        {onExpandSidebar && (
          <button
            type="button"
            className="desktop-sidebar-toggle icon-button inline-flex items-center justify-center shrink-0 w-[32px] h-[32px] mr-[10px] rounded-[8px] bg-transparent text-text hover:bg-nav-hover hover:text-ink [-webkit-app-region:no-drag] [html[data-desktop=macos]_&]:fixed [html[data-desktop=macos]_&]:left-[84px] [html[data-desktop=macos]_&]:top-[6px] [html[data-desktop=macos]_&]:w-[36px] [html[data-desktop=macos]_&]:h-[36px] [html[data-desktop=macos]_&]:m-0"
            aria-label={t("expandSidebar")}
            title={t("expandSidebar")}
            onClick={onExpandSidebar}
          >
            <PanelLeftOpen size={18} />
          </button>
        )}
        {title && (
          <span
            className="session-title min-w-0 truncate text-[14px] leading-[20px] font-medium text-ink"
            title={title}
          >
            {title}
          </span>
        )}
      </div>
      <div className="flex items-center gap-[6px] shrink-0 [-webkit-app-region:no-drag]">
        {onToggleChanges && !hideActions && (
          <OverviewPanel
            projectName={projectName}
            sessionId={sessionId}
            open={overviewOpen ?? localOverviewOpen}
            onOpenChange={onOverviewOpenChange ?? setLocalOverviewOpen}
            isRunning={isRunning}
            changesSummary={changesSummary}
            changesFolders={changesFolders}
            metrics={metrics}
            onOpen={onOverviewOpen}
            onHeightChange={onOverviewHeightChange}
            onReview={onToggleChanges}
            onOpenFiles={onOpenFiles}
          />
        )}
        {!open && !hideActions && (
          <button
            type="button"
            className="icon-button inline-flex items-center justify-center shrink-0 w-[32px] h-[32px] rounded-[8px] bg-transparent text-text hover:bg-sidebar hover:text-ink browser-toggle"
            onClick={onToggle}
            aria-label={t("openBrowser")}
            title={t("openBrowser")}
            aria-expanded={false}
            aria-controls="browser-drawer"
          >
            <PanelRightOpen size={19} />
          </button>
        )}
      </div>
    </header>
  );
}

const DEFAULT_TABS: WorkbenchTab[] = [{ id: "main", kind: "browser" }];

export function BrowserDrawer({
  open,
  onClose,
  tabs: controlledTabs,
  activeTabId: controlledActiveTabId,
  context,
  tabStatesRef,
  onRestoreLayout,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onOpenFiles,
  onOpenChanges,
  changesCount = 0,
  changesContent,
  filesContent,
  compactWidth = false,
}: {
  open: boolean;
  onClose(): void;
  tabs?: WorkbenchTab[];
  activeTabId?: string | null;
  context?: BrowserCommand["context"];
  onRestoreLayout?: (layout: BrowserLayout) => void;
  tabStatesRef?: RefObject<Record<string, BrowserState>>;
  onSelectTab?: (id: string) => void;
  onNewTab?: () => void;
  onCloseTab?: (id: string) => void;
  onOpenFiles?: () => void;
  onOpenChanges?: () => void;
  changesCount?: number;
  changesContent?: ReactNode;
  filesContent?: ReactNode;
  compactWidth?: boolean;
}) {
  const { t } = useI18n();
  const bridge = window.grimoireDesktop?.browser;
  const tabs = controlledTabs?.length ? controlledTabs : DEFAULT_TABS;
  const activeTab =
    tabs.find((tab) => tab.id === controlledActiveTabId) ?? tabs[0]!;
  const isBrowserTab = activeTab.kind === "browser";
  const activeBrowserTabId = isBrowserTab ? activeTab.id : null;

  const [agentTabId, setAgentTabId] = useState<string>();
  const [tabStates, setTabStates] = useState<Record<string, BrowserState>>(
    () => tabStatesRef?.current ?? {},
  );
  useLayoutEffect(() => {
    if (tabStatesRef) tabStatesRef.current = tabStates;
  }, [tabStatesRef, tabStates]);
  const workspace = context?.workspace;
  const threadId = context?.threadId;
  const [bound, setBound] = useState<BrowserCommand["context"] | null>();
  const [bindAttempt, setBindAttempt] = useState(0);
  const ready =
    !bridge ||
    !context ||
    (bound?.workspace === workspace && bound?.threadId === threadId);
  const [addresses, setAddresses] = useState<Record<string, string>>({});
  const prevUrlsRef = useRef<Record<string, string>>({});
  const [inputError, setInputError] = useState(false);
  const [width, setWidth] = useState<number | undefined>(() => {
    try {
      const value = Number(localStorage.getItem("grimoire.browser.width"));
      return Number.isFinite(value) && value >= 320 ? value : undefined;
    } catch {
      return undefined;
    }
  });
  const [treeOnlyWidth, setTreeOnlyWidth] = useState<number>(() => {
    try {
      const value = Number(localStorage.getItem("grimoire.files.treeWidth"));
      return Number.isFinite(value) && value >= 240 ? value : 280;
    } catch {
      return 280;
    }
  });
  const effectiveWidth = compactWidth ? treeOnlyWidth : width;
  const [resizing, setResizing] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const frameRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const close = useRef(onClose);
  close.current = onClose;

  const state = activeBrowserTabId
    ? (tabStates[activeBrowserTabId] ?? empty)
    : empty;
  const address = activeBrowserTabId
    ? (addresses[activeBrowserTabId] ?? state.url)
    : "";

  const setTabState = useCallback((tabId: string, next: BrowserState) => {
    const prevUrl = prevUrlsRef.current[tabId];
    prevUrlsRef.current[tabId] = next.url;
    setTabStates((previous) => ({ ...previous, [tabId]: next }));
    if (prevUrl !== next.url) {
      setAddresses((previous) => ({ ...previous, [tabId]: next.url }));
    }
  }, []);

  const syncBounds = useCallback(() => {
    if (!bridge) return;
    const box = viewport.current?.getBoundingClientRect();
    const floatingPanelOverlaps =
      box &&
      Array.from(
        document.querySelectorAll(
          '.overview-menu, .sidebar[data-floating="true"][data-state="open"], .project-more-menu',
        ),
      ).some((element) => {
        const panel = element.getBoundingClientRect();
        return (
          panel.left < box.right &&
          panel.right > box.left &&
          panel.top < box.bottom &&
          panel.bottom > box.top
        );
      });
    void bridge
      .command({
        action: "bounds",
        visible: Boolean(
          ready &&
          open &&
          isBrowserTab &&
          state.url &&
          !resizing &&
          box?.width &&
          !floatingPanelOverlaps &&
          !document.querySelector("dialog[open]"),
        ),
        ...(box
          ? {
              bounds: {
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
              },
            }
          : {}),
      })
      .catch(() => {});
  }, [bridge, ready, open, isBrowserTab, state.url, resizing]);

  const resizeTo = (value: number) => {
    const sidebar =
      document
        .querySelector(".app-shell.sidebar-open .sidebar")
        ?.getBoundingClientRect().width ?? 0;
    const chatMinimum =
      Number.parseFloat(
        getComputedStyle(
          panel.current?.closest(".app-shell") ?? document.documentElement,
        ).getPropertyValue("--chat-min-width"),
      ) || 360;
    const minWidth = compactWidth ? 240 : 280;
    const maximum =
      window.innerWidth <= 759
        ? window.innerWidth -
          (document.documentElement.dataset.desktop ? 144 : 72)
        : Math.max(minWidth, window.innerWidth - sidebar - chatMinimum);
    const clamped = Math.max(
      Math.min(minWidth, maximum),
      Math.min(maximum, value),
    );
    if (compactWidth) setTreeOnlyWidth(clamped);
    else setWidth(clamped);
  };

  useEffect(() => {
    if (width === undefined) return;
    try {
      localStorage.setItem("grimoire.browser.width", String(width));
    } catch {}
  }, [width]);

  useEffect(() => {
    try {
      localStorage.setItem("grimoire.files.treeWidth", String(treeOnlyWidth));
    } catch {}
  }, [treeOnlyWidth]);

  useEffect(() => {
    if (ready && open && isBrowserTab && !state.url) {
      addressInput.current?.focus();
    }
  }, [ready, open, isBrowserTab, activeBrowserTabId, state.url]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    const update = (next: BrowserState) => {
      if (!active) return;
      setTabState(next.tabId || "main", next);
    };
    const binding =
      workspace !== undefined && threadId !== undefined
        ? { workspace, threadId }
        : undefined;
    let unsubscribe: (() => void) | undefined;
    setBound(undefined);
    void bridge
      .command(
        binding ? { action: "bind", context: binding } : { action: "state" },
      )
      .then((next) => {
        if (!active) return;
        setAgentTabId(next.agentTabId);
        unsubscribe = bridge.onState((state) => {
          if (!active) return;
          setAgentTabId(state.agentTabId);
          update(state);
        });
        setBound(binding);
        const { layout, ...state } = next;
        if (layout && onRestoreLayout) {
          onRestoreLayout(layout);
          for (const [id, url] of Object.entries(layout.urls)) {
            if (!tabStatesRef?.current[id]?.url) {
              setTabState(id, {
                ...empty,
                tabId: id,
                url,
                title: new URL(url).hostname,
              });
            }
          }
        }
        if (state.url || !layout?.urls[state.tabId || "main"]) update(state);
      })
      .catch(() => {
        if (active && binding) setBound(null);
      });
    return () => {
      active = false;
      unsubscribe?.();
      void bridge.command({ action: "bounds", visible: false }).catch(() => {});
    };
  }, [
    bridge,
    workspace,
    threadId,
    bindAttempt,
    setTabState,
    onRestoreLayout,
    tabStatesRef,
  ]);

  useEffect(() => {
    if (!bridge || !ready || !bound || !controlledTabs) return;
    void bridge
      .command({
        action: "save-layout",
        context: bound,
        layout: {
          open,
          tabs: controlledTabs.map((tab) => tab.id),
          activeTabId: controlledActiveTabId ?? null,
        },
      })
      .catch(() => {});
  }, [bridge, ready, bound, open, controlledTabs, controlledActiveTabId]);

  useEffect(() => {
    syncBounds();
    if (!open) return;
    const resize = new ResizeObserver(syncBounds);
    if (viewport.current) resize.observe(viewport.current);
    let scheduled = 0;
    const observer = new MutationObserver((records) => {
      if (
        !records.some(
          (record) =>
            record.attributeName !== "style" ||
            (record.target as Element).matches(
              '.overview-menu, .sidebar[data-floating="true"], .project-more-menu',
            ),
        )
      )
        return;
      cancelAnimationFrame(scheduled);
      scheduled = requestAnimationFrame(syncBounds);
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["open", "style", "data-state"],
      subtree: true,
      childList: true,
    });
    window.addEventListener("resize", syncBounds);
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]") &&
        !document.querySelector(
          '[role="menu"][data-state="open"], [popover][data-state="open"]',
        )
      )
        close.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      resize.disconnect();
      observer.disconnect();
      cancelAnimationFrame(scheduled);
      window.removeEventListener("resize", syncBounds);
      window.removeEventListener("keydown", escape);
    };
  }, [open, syncBounds]);

  const command = async (action: BrowserCommand["action"]) => {
    if (!activeBrowserTabId) return;
    if (bridge) {
      try {
        setTabState(
          activeBrowserTabId,
          await bridge.command({ action, tabId: activeBrowserTabId }),
        );
      } catch {
        setTabStates((previous) => ({
          ...previous,
          [activeBrowserTabId]: {
            ...(previous[activeBrowserTabId] ?? empty),
            error: true,
          },
        }));
      }
    } else if (action === "clear") {
      setTabState(activeBrowserTabId, empty);
    } else if (action === "reload") {
      const iframe = frameRefs.current[activeBrowserTabId];
      if (iframe) iframe.src = state.url;
    }
  };

  const navigateTo = async (value: string) => {
    if (!activeBrowserTabId) return;
    let url: string;
    try {
      url = normalizeBrowserUrl(value);
    } catch {
      setInputError(true);
      return;
    }
    setInputError(false);
    setAddresses((previous) => ({ ...previous, [activeBrowserTabId]: url }));
    if (bridge) {
      try {
        setTabState(
          activeBrowserTabId,
          await bridge.command({
            action: "navigate",
            tabId: activeBrowserTabId,
            url,
          }),
        );
      } catch {
        setTabStates((previous) => ({
          ...previous,
          [activeBrowserTabId]: {
            ...(previous[activeBrowserTabId] ?? empty),
            url,
            error: true,
          },
        }));
      }
    } else {
      setTabState(activeBrowserTabId, {
        ...empty,
        tabId: activeBrowserTabId,
        url,
        title: new URL(url).hostname,
      });
    }
  };

  const navigate = (event: FormEvent) => {
    event.preventDefault();
    return navigateTo(address);
  };

  // A link only seeds a new tab. Returning to it must keep its current page.
  const activateTab = useEffectEvent((id: string) => {
    const initialUrl =
      activeTab.kind === "browser" && !tabStates[id]
        ? activeTab.initialUrl
        : undefined;
    const selection = bridge?.command({ action: "select-tab", tabId: id });
    if (initialUrl) {
      void selection?.catch(() => {});
      void navigateTo(initialUrl);
    } else {
      void selection?.then((next) => setTabState(id, next)).catch(() => {});
    }
  });

  useEffect(() => {
    if (ready && open && activeBrowserTabId) activateTab(activeBrowserTabId);
  }, [bridge, ready, open, activeBrowserTabId]);

  const handleCloseTab = (tab: WorkbenchTab) => {
    if (tab.kind === "browser") {
      delete prevUrlsRef.current[tab.id];
      setTabStates((previous) => {
        const next = { ...previous };
        delete next[tab.id];
        return next;
      });
      setAddresses((previous) => {
        const next = { ...previous };
        delete next[tab.id];
        return next;
      });
      if (bridge && ready) {
        void bridge
          .command({ action: "close-tab", tabId: tab.id })
          .catch(() => {});
      }
    }
    if (onCloseTab) onCloseTab(tab.id);
    else if (tab.kind === "browser") void command("clear");
  };

  if (!open) return null;

  const browserTabs = tabs.filter((tab) => tab.kind === "browser");

  return (
    <aside
      ref={panel}
      style={{ width: effectiveWidth }}
      data-compact={compactWidth ? "true" : undefined}
      className={`browser-drawer relative flex flex-col shrink-0 ${compactWidth ? "w-[280px] min-w-[240px]" : "w-[min(48vw,_700px)] min-w-[280px]"} h-full [background:var(--content-background)] [border-left:1px_solid_var(--border)] overflow-hidden [@media_(max-width:_759px)]:absolute [@media_(max-width:_759px)]:top-0 [@media_(max-width:_759px)]:right-0 [@media_(max-width:_759px)]:bottom-0 [@media_(max-width:_759px)]:z-[24] [@media_(max-width:_759px)]:w-[min(700px,_calc(100%_-_72px))] [@media_(max-width:_759px)]:min-w-0 [@media_(max-width:_759px)]:[box-shadow:-12px_0_40px_var(--theme-shadow,_#4038300d)] [@media_(max-width:_759px)]:[html[data-desktop=macos]_&]:max-w-[calc(100%_-_144px)] [&.is-resizing_.browser-resize-handle]:[background:var(--theme-focus,_#a65f4320)] [&.is-resizing]:select-none [&.is-resizing_iframe]:pointer-events-none ${resizing ? "is-resizing" : ""}`}
      id="browser-drawer"
      aria-label={
        activeTab.kind === "files"
          ? t("workspaceFiles")
          : isBrowserTab
            ? t("builtInBrowser")
            : t("workspaceChanges")
      }
    >
      <div
        className={
          "browser-resize-handle absolute top-0 bottom-0 left-0 w-[8px] z-[3] cursor-col-resize [touch-action:none] [-webkit-app-region:no-drag] [&:hover]:[background:var(--theme-focus,_#a65f4320)] [&:focus-visible]:[background:var(--theme-focus,_#a65f4320)]"
        }
        role="separator"
        aria-label={t("resizeBrowser")}
        aria-orientation="vertical"
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            x: event.clientX,
            width: panel.current?.getBoundingClientRect().width ?? 500,
          };
          setResizing(true);
        }}
        onPointerMove={(event) => {
          if (drag.current)
            resizeTo(drag.current.width + drag.current.x - event.clientX);
        }}
        onPointerUp={(event) => {
          drag.current = null;
          setResizing(false);
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          setResizing(false);
        }}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          resizeTo(
            (panel.current?.getBoundingClientRect().width ?? 500) +
              (event.key === "ArrowLeft" ? 24 : -24),
          );
        }}
      />

      <div
        className={
          "browser-tabbar flex items-center gap-[5px] h-[48px] min-h-[48px] px-[9px] py-[6px] [border-bottom:1px_solid_var(--border)] [-webkit-app-region:no-drag]"
        }
      >
        <div
          className="flex items-center gap-[4px] flex-1 min-w-0 overflow-x-auto"
          role="tablist"
          aria-label={t("builtInBrowser")}
        >
          {tabs.map((tab) => {
            const selected = tab.id === activeTab.id;
            const agentActive =
              ready && tab.kind === "browser" && tab.id === agentTabId;
            const tabBrowserState =
              tab.kind === "browser" ? (tabStates[tab.id] ?? empty) : undefined;
            const label =
              tab.kind === "files"
                ? t("workspaceFiles")
                : tab.kind === "changes"
                  ? t("workspaceChanges")
                  : tabBrowserState?.title || t("newBrowserTab");
            const showClose = Boolean(
              onCloseTab || (tab.kind === "browser" && tabBrowserState?.url),
            );
            return (
              <div
                key={tab.id}
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                title={agentActive ? `${label} · ${t("agentUsingTab")}` : label}
                aria-description={agentActive ? t("agentUsingTab") : undefined}
                className={`browser-tab ${agentActive ? "ring-1 ring-inset ring-accent" : ""} group/tab inline-flex items-center gap-[6px] min-w-[80px] max-w-max basis-[200px] h-[34px] pl-[10px] ${showClose ? "pr-[4px]" : "pr-[10px]"} rounded-[8px] text-[12px] leading-[18px] cursor-pointer select-none ${
                  selected
                    ? "bg-chat-selected text-ink font-medium"
                    : "bg-transparent text-text hover:bg-nav-hover hover:text-ink"
                }`}
                onClick={() => onSelectTab?.(tab.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectTab?.(tab.id);
                  } else if (
                    event.key === "ArrowLeft" ||
                    event.key === "ArrowRight"
                  ) {
                    event.preventDefault();
                    const idx = tabs.findIndex((entry) => entry.id === tab.id);
                    const nextIdx =
                      event.key === "ArrowRight"
                        ? (idx + 1) % tabs.length
                        : (idx - 1 + tabs.length) % tabs.length;
                    onSelectTab?.(tabs[nextIdx]!.id);
                  }
                }}
              >
                {tab.kind === "files" ? (
                  <FolderTree size={14} className="shrink-0" />
                ) : tab.kind === "changes" ? (
                  <GitCompareArrows size={14} className="shrink-0" />
                ) : agentActive ? (
                  <Sparkles
                    size={14}
                    className="shrink-0 text-accent motion-safe:animate-pulse"
                  />
                ) : (
                  <Globe size={14} className="shrink-0" />
                )}
                <span className="truncate">
                  {label}
                  {tab.kind === "changes" && changesCount > 0 && (
                    <span className="ml-[6px] font-mono text-[11px] leading-[16px] text-text">
                      {changesCount > 99 ? "99+" : changesCount}
                    </span>
                  )}
                </span>
                {showClose && (
                  <button
                    type="button"
                    className={`inline-flex items-center justify-center shrink-0 w-[22px] h-[22px] rounded-[5px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink ${selected ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100"}`}
                    aria-label={t("closeBrowserTab")}
                    onClick={(event) => {
                      event.stopPropagation();
                      handleCloseTab(tab);
                    }}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
            title={t("newBrowserTab")}
            aria-label={t("newBrowserTab")}
            onClick={() => {
              if (onNewTab) onNewTab();
              else void command("clear");
            }}
          >
            <Plus size={16} />
          </button>
        </div>
        <button
          type="button"
          className="inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink browser-drawer-close"
          title={t("closeBrowser")}
          aria-label={t("closeBrowser")}
          onClick={onClose}
        >
          <PanelRightClose size={17} />
        </button>
      </div>

      {filesContent && tabs.some((tab) => tab.kind === "files") && (
        <div
          className={
            activeTab.kind === "files"
              ? "flex flex-1 min-h-0 min-w-0"
              : "hidden"
          }
        >
          {filesContent}
        </div>
      )}
      {activeTab.kind === "files" ? null : !isBrowserTab ? (
        changesContent
      ) : !ready ? (
        <div className="flex flex-1 items-center justify-center text-text">
          {bound === null ? (
            <button
              type="button"
              className="rounded-[9px] border border-border bg-surface px-3 py-2 text-[12px] text-ink hover:bg-sidebar"
              onClick={() => setBindAttempt((attempt) => attempt + 1)}
            >
              {t("retryConnection")}
            </button>
          ) : (
            <LoaderCircle
              className="animate-grimoire-spin"
              size={16}
              aria-label={t("connecting")}
            />
          )}
        </div>
      ) : (
        <>
          {state.url && (
            <div
              className={
                "browser-navigation flex items-center gap-[3px] min-h-[44px] pt-[6px] pr-[9px] pb-[6px] pl-[9px] [border-bottom:1px_solid_var(--border)] [&_>_.icon-button]:w-[26px] [&_>_.icon-button]:h-[30px] [&_form]:flex [&_form]:items-center [&_form]:flex-1 [&_form]:min-w-0 [&_form]:h-[32px] [&_form]:pl-[10px] [&_form]:rounded-[8px] [&_form]:bg-sidebar [&_input]:flex-1 [&_input]:w-0 [&_input]:min-w-0 [&_input]:[border:0] [&_input]:[outline:none] [&_input]:text-ink [&_input]:bg-transparent [&_input]:text-[12px] [&_input:focus-visible]:[outline:none]"
              }
            >
              <button
                type="button"
                className={
                  "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                }
                aria-label={t("browserBack")}
                title={t("browserBack")}
                disabled={!state.canGoBack}
                onClick={() => void command("back")}
              >
                <ArrowLeft size={16} />
              </button>
              <button
                type="button"
                className={
                  "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                }
                aria-label={t("browserForward")}
                title={t("browserForward")}
                disabled={!state.canGoForward}
                onClick={() => void command("forward")}
              >
                <ArrowRight size={16} />
              </button>
              <button
                type="button"
                className={
                  "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                }
                aria-label={t("browserReload")}
                title={t("browserReload")}
                onClick={() => void command("reload")}
              >
                {state.loading ? (
                  <LoaderCircle
                    size={15}
                    className={"spin animate-grimoire-spin"}
                  />
                ) : (
                  <RotateCw size={15} />
                )}
              </button>
              <form onSubmit={(event) => void navigate(event)}>
                <input
                  ref={addressInput}
                  value={address}
                  onChange={(event) => {
                    if (!activeBrowserTabId) return;
                    setAddresses((previous) => ({
                      ...previous,
                      [activeBrowserTabId]: event.target.value,
                    }));
                  }}
                  aria-label={t("browserAddress")}
                  spellCheck={false}
                  autoCapitalize="none"
                />
                <button
                  type="submit"
                  className={
                    "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                  }
                  aria-label={t("openUrl")}
                >
                  <ArrowUpRight size={15} />
                </button>
              </form>
            </div>
          )}
          {inputError && (
            <p
              className={
                "browser-input-error mt-0 mr-0 mb-0 ml-0 pt-[10px] pr-[15px] pb-[10px] pl-[15px] [color:var(--theme-danger,_#a05f45)] text-[12px]"
              }
              role="alert"
            >
              {t("invalidBrowserUrl")}
            </p>
          )}
          <div
            ref={viewport}
            className={
              "browser-viewport relative flex-1 min-h-0 ml-[8px] [&_>_iframe]:w-full [&_>_iframe]:h-full [&_>_iframe]:[border:0] [&_>_iframe]:[background:var(--theme-panel,_white)]"
            }
          >
            {!state.url ? (
              <div
                className={
                  "browser-new-tab flex flex-col items-center gap-[20px] pt-[clamp(100px,_20vh,_210px)] pr-[28px] pb-[32px] pl-[28px] [&_>_p]:mt-0 [&_>_p]:mr-0 [&_>_p]:mb-0 [&_>_p]:ml-0 [&_>_p]:text-muted [&_>_p]:text-[11px]"
                }
              >
                <div className={"browser-home-mark text-accent opacity-[0.7]"}>
                  <Globe size={30} strokeWidth={1.3} />
                </div>
                <form
                  className={
                    "browser-search [&_input]:flex-1 [&_input]:w-0 [&_input]:min-w-0 [&_input]:[border:0] [&_input]:[outline:none] [&_input]:text-ink [&_input]:bg-transparent [&_input]:text-[13px] [&_input:focus-visible]:[outline:none] flex items-center gap-[12px] w-full max-w-[540px] min-h-[48px] pt-[5px] pr-[9px] pb-[5px] pl-[17px] [border:1px_solid_var(--border)] rounded-[26px] text-muted bg-sidebar [&:focus-within]:border-accent-border [&:focus-within]:[box-shadow:0_0_0_3px_var(--theme-focus,_#a65f4308)] [&_input::placeholder]:text-muted"
                  }
                  onSubmit={(event) => void navigate(event)}
                >
                  <Search size={18} />
                  <input
                    ref={addressInput}
                    value={address}
                    onChange={(event) => {
                      if (!activeBrowserTabId) return;
                      setAddresses((previous) => ({
                        ...previous,
                        [activeBrowserTabId]: event.target.value,
                      }));
                      setInputError(false);
                    }}
                    aria-label={t("browserAddress")}
                    placeholder={t("browserSearchPlaceholder")}
                    spellCheck={false}
                    autoCapitalize="none"
                  />
                  <button
                    type="submit"
                    className={
                      "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                    }
                    aria-label={t("openUrl")}
                    disabled={!address.trim()}
                  >
                    <ArrowRight size={18} />
                  </button>
                </form>
                {(onOpenFiles || onOpenChanges) && (
                  <div className="browser-new-tab-actions w-full max-w-[540px] flex flex-col gap-[10px] pt-[12px]">
                    <div className="text-[12px] leading-[18px] font-medium text-muted">
                      {t("drawerOpenSection")}
                    </div>
                    <div className="grid grid-cols-2 gap-[10px] w-full">
                      {onOpenFiles && (
                        <button
                          type="button"
                          className="drawer-open-files flex flex-col items-start gap-[12px] min-w-0 p-[16px] rounded-[14px] border border-border bg-sidebar/60 text-left transition-colors hover:bg-nav-hover hover:border-accent-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                          onClick={onOpenFiles}
                        >
                          <FolderTree
                            size={18}
                            className="shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="w-full truncate text-[13px] leading-[20px] font-medium text-ink">
                            {t("workspaceFiles")}
                          </span>
                        </button>
                      )}
                      {onOpenChanges && (
                        <button
                          type="button"
                          className="drawer-open-changes flex flex-col items-start gap-[12px] min-w-0 p-[16px] rounded-[14px] border border-border bg-sidebar/60 text-left transition-colors hover:bg-nav-hover hover:border-accent-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                          onClick={onOpenChanges}
                        >
                          <div className="w-full flex items-center justify-between gap-[6px]">
                            <GitCompareArrows
                              size={18}
                              className="shrink-0 text-muted"
                              aria-hidden="true"
                            />
                            {changesCount > 0 && (
                              <span className="font-mono text-[12px] leading-[18px] text-muted tabular-nums">
                                {changesCount > 99 ? "99+" : changesCount}
                              </span>
                            )}
                          </div>
                          <span className="w-full truncate text-[13px] leading-[20px] font-medium text-ink">
                            {t("workspaceChanges")}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : state.error ? (
              <div
                className={
                  "browser-page-error flex flex-col items-center justify-center gap-[15px] h-full pt-[24px] pr-[24px] pb-[24px] pl-[24px] text-text text-center text-[13px]"
                }
              >
                <Globe size={28} />
                <p>
                  {t(
                    state.errorCode.includes("CERT_")
                      ? "browserCertificateFailed"
                      : "browserLoadFailed",
                  )}
                </p>
                {state.errorCode && <code>{state.errorCode}</code>}
                <button
                  type="button"
                  className={
                    "outline-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap text-ink [border:1px_solid_var(--border)] bg-surface rounded-[9px] text-[12px] pt-[9px] pr-[13px] pb-[9px] pl-[13px] [&_>_svg]:block [&_>_svg]:shrink-0 [&:hover]:border-accent-border [&:hover]:bg-accent-soft"
                  }
                  onClick={() => void command("reload")}
                >
                  {t("browserReload")}
                </button>
              </div>
            ) : null}
            {!bridge &&
              browserTabs.map((tab) => {
                const tabUrl = tabStates[tab.id]?.url;
                if (!tabUrl) return null;
                const visible = tab.id === activeBrowserTabId && !state.error;
                return (
                  <iframe
                    key={tab.id}
                    ref={(node) => {
                      frameRefs.current[tab.id] = node;
                    }}
                    src={tabUrl}
                    title={tabStates[tab.id]?.title || tabUrl}
                    sandbox="allow-scripts allow-forms allow-same-origin"
                    // Keep inactive frames sized so Chromium preserves their scroll position.
                    className={
                      visible
                        ? "absolute inset-0"
                        : "absolute inset-0 invisible"
                    }
                    inert={!visible}
                  />
                );
              })}
          </div>
        </>
      )}
    </aside>
  );
}
