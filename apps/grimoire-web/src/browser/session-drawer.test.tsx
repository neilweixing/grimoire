// @vitest-environment happy-dom
// @vitest-environment-options {"happyDOM":{"settings":{"disableIframePageLoading":true}}}
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../app";
import type { BrowserCommand } from "@grimoire/core";

const chat = vi.hoisted(() => ({ currentId: "a", currentRemoteId: "a" }));
vi.mock("../chat/use-chat", () => ({
  useGrimoireChat: () => ({
    ...chat,
    conversations: [],
    selectChat: vi.fn(),
  }),
}));
vi.mock("../shared/api/api", () => ({
  api: async (path: string) =>
    path === "/pi/workspaces"
      ? [{ id: "default", path: "/project", name: "Project" }]
      : [],
}));
vi.mock("@assistant-ui/react", () => ({
  AssistantRuntimeProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../chat/thread", () => ({
  ChatThread: ({ onOpenLink }: { onOpenLink: (url: string) => void }) => (
    <button
      className="chat-link"
      onClick={() => onOpenLink("https://example.org/guide#intro")}
    >
      Docs
    </button>
  ),
  GrimoireMark: () => null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const renderChat = async (id: string, remoteId = id) => {
  Object.assign(chat, { currentId: id, currentRemoteId: remoteId });
  await act(async () => root.render(<App />));
};
const click = async (selector: string) => {
  await act(async () =>
    container.querySelector<HTMLElement>(selector)!.click(),
  );
};
const tabs = () => [...container.querySelectorAll('[role="tab"]')];
const drawer = () => container.querySelector(".browser-drawer");

beforeEach(() => {
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.grimoireDesktop;
});

it("restores the selected tab and keeps other chats closed", async () => {
  await renderChat("a");
  await click(".browser-toggle");
  await click(".browser-tabbar [role=tablist] > button");
  await renderChat("b");
  expect(drawer()).toBeNull();
  await click(".browser-toggle");
  expect(tabs()).toHaveLength(1);
  await click(".browser-drawer-close");
  await renderChat("a");
  expect(tabs()).toHaveLength(2);
  expect(tabs()[1]!.getAttribute("aria-selected")).toBe("true");
  await renderChat("b");
  expect(drawer()).toBeNull();
});

it("keeps draft tabs when Pi assigns a remote ID and forgets closed tabs", async () => {
  await renderChat("draft");
  await click(".browser-toggle");
  await click(".browser-tabbar [role=tablist] > button");
  await renderChat("draft", "saved");
  expect(tabs()).toHaveLength(2);
  await renderChat("b");
  await renderChat("new-local-id", "saved");
  expect(tabs()).toHaveLength(2);
  await click("[role=tab][aria-selected=true] button");
  await renderChat("b");
  await renderChat("new-local-id", "saved");
  expect(tabs()).toHaveLength(1);
  await click("[role=tab] button");
  await renderChat("b");
  await renderChat("new-local-id", "saved");
  expect(drawer()).toBeNull();
});

it("binds the desktop session before selecting its restored tab", async () => {
  let bound: string | null | undefined;
  const selections: [string | null | undefined, string | undefined][] = [];
  const command = vi.fn(async (cmd: BrowserCommand) => {
    if (cmd.action === "bind") bound = cmd.context?.threadId;
    if (cmd.action === "select-tab") selections.push([bound, cmd.tabId]);
    return {
      tabId: cmd.tabId,
      url: `https://example.test/${bound}/${cmd.tabId || "main"}`,
      title: `${bound}-${cmd.tabId || "main"}`,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: false,
      errorCode: "",
      ignoreCertificateErrors: false,
    };
  });
  window.grimoireDesktop = {
    browser: { command, onState: () => () => {}, onOpen: () => () => {} },
  };
  await renderChat("a");
  await click(".browser-toggle");
  await click(".browser-tabbar [role=tablist] > button");
  const tabId = selections.at(-1)![1];
  expect(tabId).toMatch(/^tab-/);
  await renderChat("b");
  await click(".browser-toggle");
  expect(drawer()!.querySelector("input")!.value).toBe(
    "https://example.test/b/main",
  );
  selections.length = 0;
  await renderChat("a");
  expect(selections).toEqual([["a", tabId]]);
  expect(drawer()!.querySelector("input")!.value).toBe(
    `https://example.test/a/${tabId}`,
  );
});

it("does not select a tab in the previous desktop session if binding fails", async () => {
  const command = vi.fn(async (cmd: BrowserCommand) => {
    if (cmd.action === "bind") throw new Error("Session unavailable");
    throw new Error("Unexpected command");
  });
  window.grimoireDesktop = {
    browser: { command, onState: () => () => {}, onOpen: () => () => {} },
  };
  await renderChat("a");
  await click(".browser-toggle");
  expect(command).not.toHaveBeenCalledWith(
    expect.objectContaining({ action: "select-tab" }),
  );
  await click(".browser-drawer-close");
  expect(drawer()).toBeNull();
});

it.each([false, true])(
  "restores saved tabs before persisting the layout (link opened during bind: %s)",
  async (openLink) => {
    let finishBind!: () => void;
    const binding = new Promise<void>((resolve) => {
      finishBind = resolve;
    });
    const layout = {
      open: true,
      tabs: ["main", "tab-2"],
      activeTabId: "tab-2",
      urls: { "tab-2": "https://example.test/" },
    };
    const command = vi.fn(async (cmd: BrowserCommand) => {
      if (cmd.action === "bind") await binding;
      return {
        tabId: cmd.tabId ?? "main",
        url: cmd.tabId === "tab-2" ? layout.urls["tab-2"] : "",
        title: "",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: false,
        errorCode: "",
        ignoreCertificateErrors: false,
        layout: cmd.action === "bind" ? layout : undefined,
      };
    });
    window.grimoireDesktop = {
      browser: { command, onState: () => () => {}, onOpen: () => () => {} },
    };
    await renderChat("saved");
    if (openLink) await click(".chat-link");
    expect(command.mock.calls.map(([cmd]) => cmd.action)).not.toContain(
      "navigate",
    );
    await act(async () => finishBind());
    if (openLink) {
      expect(tabs()).toHaveLength(3);
      expect(tabs()[2]!.getAttribute("aria-selected")).toBe("true");
      const navigation = command.mock.calls.find(
        ([cmd]) => cmd.action === "navigate",
      )?.[0];
      expect(navigation?.url).toBe("https://example.org/guide#intro");
      expect(command).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "save-layout",
          layout: {
            open: true,
            tabs: [...layout.tabs, navigation!.tabId],
            activeTabId: navigation!.tabId,
          },
        }),
      );
      return;
    }
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(command).toHaveBeenCalledWith({
      action: "select-tab",
      tabId: "tab-2",
    });
    expect(
      command.mock.calls.some(
        ([c]) => c.action === "save-layout" && !c.layout?.tabs.length,
      ),
    ).toBe(false);
    await click(".browser-drawer-close");
    expect(command).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "save-layout",
        layout: { open: false, tabs: layout.tabs, activeTabId: "tab-2" },
      }),
    );
  },
);

it("opens a chat link in a fresh tab only once and keeps it in the owning session", async () => {
  const command = vi.fn(async (cmd: BrowserCommand) => ({
    tabId: cmd.tabId,
    url: cmd.url ?? "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: false,
    errorCode: "",
    ignoreCertificateErrors: false,
  }));
  window.grimoireDesktop = {
    browser: { command, onState: () => () => {}, onOpen: () => () => {} },
  };
  await renderChat("a");
  await click(".browser-toggle");
  await click(".chat-link");
  expect(tabs()).toHaveLength(2);
  expect(tabs()[1]!.getAttribute("aria-selected")).toBe("true");
  const navigations = () =>
    command.mock.calls
      .map(([cmd]) => cmd)
      .filter((cmd) => cmd.action === "navigate");
  expect(navigations()).toEqual([
    {
      action: "navigate",
      tabId: expect.stringMatching(/^tab-/),
      url: "https://example.org/guide#intro",
    },
  ]);
  await renderChat("b");
  expect(drawer()).toBeNull();
  await renderChat("a");
  expect(tabs()).toHaveLength(2);
  expect(navigations()).toHaveLength(1);
});

it("keeps the original web iframe mounted while opening another link or a blank tab", async () => {
  await renderChat("web");
  await click(".chat-link");
  const first = drawer()!.querySelector("iframe")!;
  expect(first.hasAttribute("inert")).toBe(false);
  await click(".chat-link");
  expect(drawer()!.querySelectorAll("iframe")).toHaveLength(2);
  expect(first.isConnected).toBe(true);
  expect(first.hasAttribute("inert")).toBe(true);
  await click(".browser-tabbar [role=tablist] > button");
  expect(first.isConnected).toBe(true);
  await click('[role="tab"]');
  expect(drawer()!.querySelector("iframe:not([inert])")).toBe(first);
});
