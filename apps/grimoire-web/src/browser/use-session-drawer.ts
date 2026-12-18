import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type RefObject,
} from "react";
import type { BrowserLayout, BrowserState } from "@grimoire/core";
import { chatKey } from "../workspaces/chat-completion";
import type { WorkbenchTab } from "./browser-drawer";

type DrawerState = {
  open: boolean;
  tabs: WorkbenchTab[];
  activeTabId: string | null;
  tabStatesRef: RefObject<Record<string, BrowserState>>;
};

export type DrawerSessions = Map<string, DrawerState>;

export function useSessionDrawer(
  sessions: DrawerSessions,
  workspaceId: string,
  localId: string,
  threadId: string,
) {
  const key = chatKey(workspaceId, threadId);
  const localKey = chatKey(workspaceId, localId);
  // Pi keeps the local ID while a draft receives its permanent thread ID.
  const restore = () => ({
    key,
    drawer: sessions.get(key) ??
      sessions.get(localKey) ?? {
        open: false,
        tabs: [],
        activeTabId: null,
        tabStatesRef: { current: {} },
      },
  });
  const [current, setCurrent] = useState(restore);
  // Switch before rendering children so an old tab never targets the new chat.
  if (current.key !== key) setCurrent(restore());

  useLayoutEffect(() => {
    if (current.drawer.tabs.length) sessions.set(key, current.drawer);
    else sessions.delete(key);
    if (localKey !== key) sessions.delete(localKey);
  }, [sessions, key, localKey, current]);

  const openTab = useCallback((tab: WorkbenchTab) => {
    setCurrent(({ key, drawer }) => ({
      key,
      drawer: {
        ...drawer,
        open: true,
        tabs: drawer.tabs.some((entry) => entry.id === tab.id)
          ? drawer.tabs
          : [...drawer.tabs, tab],
        activeTabId: tab.id,
      },
    }));
  }, []);

  useEffect(
    () =>
      window.grimoireDesktop?.browser.onOpen(() =>
        openTab({ id: "main", kind: "browser" }),
      ),
    [openTab],
  );

  const restoreLayout = useCallback((layout: BrowserLayout) => {
    setCurrent((previous) => {
      if (previous.drawer.tabs.length) return previous;
      return {
        ...previous,
        drawer: {
          ...previous.drawer,
          open: layout.open,
          activeTabId: layout.activeTabId,
          tabs: layout.tabs.map((id): WorkbenchTab =>
            id === "changes"
              ? { id, kind: "changes" }
              : { id, kind: "browser" },
          ),
        },
      };
    });
  }, []);
  const { drawer } = current;
  const update = (patch: Partial<DrawerState>) =>
    setCurrent({ key, drawer: { ...drawer, ...patch } });
  const closeTab = (id: string) => {
    const index = drawer.tabs.findIndex((tab) => tab.id === id);
    if (index === -1) return;
    const tabs = drawer.tabs.filter((tab) => tab.id !== id);
    update({
      tabs,
      open: tabs.length > 0,
      activeTabId:
        drawer.activeTabId === id
          ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null)
          : drawer.activeTabId,
    });
  };

  return {
    ...drawer,
    restoreLayout,
    show: () =>
      drawer.activeTabId
        ? update({ open: true })
        : openTab({ id: "main", kind: "browser" }),
    showChanges: () => openTab({ id: "changes", kind: "changes" }),
    addTab: () =>
      openTab({ id: `tab-${crypto.randomUUID()}`, kind: "browser" }),
    selectTab: (id: string) => update({ activeTabId: id }),
    closeTab,
    hide: () => update({ open: false }),
  };
}
