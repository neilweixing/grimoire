// @vitest-environment happy-dom
// @vitest-environment-options {"happyDOM":{"settings":{"disableIframePageLoading":true}}}
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../app";
import type { BrowserCommand } from "@grimoire/core";

const chat = vi.hoisted(() => ({
  currentId: "a",
  currentRemoteId: "a",
  isRunning: false,
}));
vi.mock("../chat/metrics/pi-metrics", () => ({
  usePiMetrics: () => ({
    totalTokens: null,
    latestCacheHitRate: null,
    contextUsedPercent: null,
  }),
}));
vi.mock("../chat/use-chat", () => ({
  useGrimoireChat: () => ({
    ...chat,
    conversations: [],
    selectChat: vi.fn(),
    createChat: vi.fn(),
  }),
}));
const apiMock = vi.hoisted(() =>
  vi.fn(async (path: string) => {
    if (path === "/pi/workspaces")
      return [{ id: "default", path: "/project", name: "Project" }];
    if (path === "/integrations")
      return { plugins: [], diagnostics: [], pendingReloads: 0 };
    if (path.startsWith("/pi/workspaces/default/files/tree"))
      return {
        folder: "/project",
        path: "",
        truncated: false,
        entries: [{ name: "app.ts", path: "app.ts", type: "file", size: 12 }],
      };
    if (path.startsWith("/pi/workspaces/default/files/content"))
      return {
        folder: "/project",
        path: "app.ts",
        name: "app.ts",
        kind: "text",
        mimeType: "text/plain",
        language: "typescript",
        size: 12,
        content: "const x = 1;",
        tooLarge: false,
        truncated: false,
      };
    return [];
  }),
);
vi.mock("../shared/api/api", () => ({
  api: apiMock,
}));
vi.mock("@assistant-ui/react", () => ({
  AssistantRuntimeProvider: ({ children }: React.PropsWithChildren) => children,
  useAui: () => ({
    composer: {
      getState: () => ({ text: "" }),
      setText: vi.fn(),
    },
  }),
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
  chat.isRunning = false;
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.grimoireDesktop;
});

it("opens Overview only on a session's first run and preserves manual closure across sessions", async () => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  const overview = () => container.querySelector(".overview-menu");
  try {
    await renderChat("a");
    expect(overview()).toBeNull();
    const draft = container.querySelector<HTMLButtonElement>(".chat-link")!;
    draft.focus();
    chat.isRunning = true;
    await renderChat("a");
    expect(overview()).not.toBeNull();
    expect(document.activeElement).toBe(draft);
    await click(".overview-toggle");
    expect(overview()).toBeNull();

    chat.isRunning = false;
    await renderChat("a");
    chat.isRunning = true;
    await renderChat("a");
    expect(overview()).toBeNull();
    await renderChat("b");
    expect(overview()).not.toBeNull();
    await renderChat("a");
    expect(overview()).toBeNull();
    await renderChat("new-local-a", "a");
    expect(overview()).toBeNull();

    await click(".overview-toggle");
    expect(overview()).not.toBeNull();
    await click(".overview-toggle");
    await click(".plugins-button");
    await click(".new-chat-button");
    expect(overview()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
  }
});

it("preserves a draft's manual Overview closure when Pi assigns its remote ID", async () => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  try {
    await renderChat("draft");
    await click(".overview-toggle");
    await click(".overview-toggle");
    chat.isRunning = true;
    await renderChat("draft", "saved");
    expect(container.querySelector(".overview-menu")).toBeNull();
    await renderChat("reloaded-local", "saved");
    expect(container.querySelector(".overview-menu")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
  }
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

it("keeps the native browser visible beside Overview and hides it only when their bounds overlap", async () => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  let overlapsBrowser = false;
  const original = HTMLElement.prototype.getBoundingClientRect;
  const geometry = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("overview-menu"))
        return new DOMRect(overlapsBrowser ? 920 : 500, 60, 252, 100);
      return this.classList.contains("browser-viewport")
        ? new DOMRect(900, 48, 380, 650)
        : original.call(this);
    });
  const command = vi.fn(async (_cmd: BrowserCommand) => ({
    tabId: "main",
    url: "https://example.test/",
    title: "Fixture",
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
  const bounds = () =>
    command.mock.calls
      .map(([cmd]) => cmd)
      .filter((cmd) => cmd.action === "bounds");
  try {
    await renderChat("overview");
    await click(".browser-toggle");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(bounds().at(-1)?.visible).toBe(true);
    });
    const previous = bounds().length;
    await click(".overview-toggle");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(bounds().length).toBeGreaterThan(previous);
      expect(bounds().at(-1)?.visible).toBe(true);
    });
    expect(container.querySelector(".overview-menu")).not.toBeNull();
    overlapsBrowser = true;
    await act(async () => window.dispatchEvent(new Event("resize")));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(bounds().at(-1)?.visible).toBe(false);
    });
  } finally {
    geometry.mockRestore();
    await click(".overview-toggle");
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
  }
});

it("hides the native browser only while a sidebar project menu overlaps it", async () => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  let menuLeft = 100;
  const original = HTMLElement.prototype.getBoundingClientRect;
  const geometry = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("browser-viewport"))
        return new DOMRect(360, 48, 500, 650);
      if (this.classList.contains("sidebar"))
        return new DOMRect(0, 0, 264, 800);
      if (this.classList.contains("project-more-menu"))
        return new DOMRect(menuLeft, 200, 190, 150);
      return original.call(this);
    });
  const command = vi.fn(async (_cmd: BrowserCommand) => ({
    tabId: "main",
    url: "https://example.test/",
    title: "Fixture",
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
  const bounds = () =>
    command.mock.calls
      .map(([cmd]) => cmd)
      .filter((cmd) => cmd.action === "bounds");
  const expectVisible = async (visible: boolean) => {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(bounds().at(-1)?.visible).toBe(visible);
    });
  };
  try {
    await renderChat("sidebar-menu");
    await click(".browser-toggle");
    await expectVisible(true);
    await click(".collapse-sidebar");
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".sidebar-edge")!.focus(),
    );
    await click(".project-actions [aria-haspopup=menu]");
    expect(document.querySelector(".project-more-menu")).not.toBeNull();
    await expectVisible(true);

    menuLeft = 240;
    await act(async () => window.dispatchEvent(new Event("resize")));
    await expectVisible(false);
    menuLeft = 100;
    await act(async () => window.dispatchEvent(new Event("resize")));
    await expectVisible(true);
    menuLeft = 240;
    await act(async () => window.dispatchEvent(new Event("resize")));
    await expectVisible(false);
    await click(".project-actions [aria-haspopup=menu]");
    expect(document.querySelector(".project-more-menu")).toBeNull();
    await expectVisible(true);
    await click(".project-actions [aria-haspopup=menu]");
    await expectVisible(false);
    await click(".project-actions [aria-haspopup=menu]");
    await expectVisible(true);
  } finally {
    geometry.mockRestore();
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
  }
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

it("opens the files tab from the Overview panel in compact tree-only mode, expands on file selection, and hides the native browser", async () => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  const original = HTMLElement.prototype.getBoundingClientRect;
  const geometry = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("browser-viewport")
        ? new DOMRect(900, 48, 380, 650)
        : original.call(this);
    });
  const command = vi.fn(async (_cmd: BrowserCommand) => ({
    tabId: "main",
    url: "https://example.test/",
    title: "Fixture",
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
  const bounds = () =>
    command.mock.calls
      .map(([cmd]) => cmd)
      .filter((cmd) => cmd.action === "bounds");

  try {
    await renderChat("files-tab");
    await click(".browser-toggle");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(bounds().at(-1)?.visible).toBe(true);
    });

    expect(container.querySelector(".files-toggle")).toBeNull();
    expect(container.querySelector(".files-tab-trigger")).toBeNull();
    await click(".overview-toggle");
    await click(".overview-files-item");
    expect(drawer()?.getAttribute("data-compact")).toBe("true");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(bounds().at(-1)?.visible).toBe(false);
      expect(container.querySelector('[role="treeitem"]')).not.toBeNull();
    });
    expect(container.querySelector(".files-preview-pane")).toBeNull();

    await act(async () =>
      container.querySelector<HTMLButtonElement>('[role="treeitem"]')!.click(),
    );
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector(".files-preview-pane")).not.toBeNull();
    });
    expect(drawer()?.getAttribute("data-compact")).toBeNull();

    // Switching away and back preserves the selected file preview without resetting width.
    await act(async () => (tabs()[0] as HTMLElement).click());
    expect(drawer()?.getAttribute("data-compact")).toBeNull();
    await act(async () => (tabs()[1] as HTMLElement).click());
    expect(container.querySelector(".files-preview-pane")).not.toBeNull();
    expect(drawer()?.getAttribute("data-compact")).toBeNull();

    await click(".files-preview-close");
    expect(drawer()?.getAttribute("data-compact")).toBe("true");
  } finally {
    geometry.mockRestore();
    await click(".overview-toggle");
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
  }
});

it("shows Files and Changes quick-open cards on an empty drawer tab", async () => {
  await renderChat("empty-drawer-cards");
  await click(".browser-toggle");
  expect(container.querySelector(".drawer-open-files")).not.toBeNull();
  expect(container.querySelector(".drawer-open-changes")).not.toBeNull();

  await click(".drawer-open-files");
  expect(drawer()?.getAttribute("data-compact")).toBe("true");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector('[role="treeitem"]')).not.toBeNull();
  });

  await act(async () => (tabs()[0] as HTMLElement).click());
  await click(".drawer-open-changes");
  expect(tabs().at(-1)?.getAttribute("aria-selected")).toBe("true");
});
