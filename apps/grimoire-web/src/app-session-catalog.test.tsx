// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./app";
import type { CatalogStreamState } from "./workspaces/catalog-events";

const fixture = vi.hoisted(() => ({
  canNavigate: true,
  conversations: [] as { id: string; remoteId: string; title: string }[],
  emit: undefined as
    | ((state: CatalogStreamState, update: { snapshot: boolean }) => void)
    | undefined,
  emitError: undefined as ((failed: boolean) => void) | undefined,
  request: vi.fn(),
}));
const workspaces = [
  { id: "one", name: "One", path: "/one" },
  { id: "two", name: "Two", path: "/two" },
];

const streamThread = (
  workspaceId: string,
  id: string,
  title: string,
  overrides: Partial<CatalogStreamState["threads"][number]> = {},
) => ({
  id,
  workspaceId,
  title,
  status: "idle" as const,
  archived: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  messageCount: 1,
  sessionFile: `/sessions/${id}.jsonl`,
  ...overrides,
});

const emitCatalog = async (
  threads: CatalogStreamState["threads"],
  options: { snapshot?: boolean; version?: number } = {},
) => {
  await act(async () =>
    fixture.emit?.(
      {
        version: options.version ?? 1,
        workspaceIds: workspaces.map((workspace) => workspace.id),
        threads,
      },
      { snapshot: options.snapshot ?? true },
    ),
  );
};

vi.mock("./chat/metrics/pi-metrics", () => ({
  usePiMetrics: () => ({
    totalTokens: null,
    latestCacheHitRate: null,
    contextUsedPercent: null,
  }),
}));
vi.mock("./chat/use-chat", () => ({
  useGrimoireChat: () => ({
    conversations: fixture.conversations,
    canSelectWorkspace: () => fixture.canNavigate,
    selectChat: vi.fn(),
    createChat: vi.fn(),
    deleteChat: vi.fn(),
    runtime: { threads: { switchToNewThread: vi.fn() } },
  }),
}));
vi.mock("./shared/api/api", () => ({
  api: async (path: string, init?: RequestInit) => {
    fixture.request(path, init);
    return path === "/pi/workspaces" ? workspaces : { providers: [] };
  },
}));
vi.mock("./workspaces/catalog-events", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./workspaces/catalog-events")>();
  return {
    ...actual,
    connectCatalogStream: (options: {
      onState?: (
        state: CatalogStreamState,
        update: { snapshot: boolean },
      ) => void;
      onError?: (failed: boolean) => void;
    }) => {
      fixture.emit = options.onState;
      fixture.emitError = options.onError;
      return { state: () => actual.initialCatalogState, close() {} };
    },
  };
});
vi.mock("@assistant-ui/react", () => ({
  AssistantRuntimeProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("./chat/thread", () => ({
  ChatThread: () => null,
  GrimoireMark: () => null,
}));
vi.mock("./browser/browser-drawer", () => ({
  BrowserDrawer: () => null,
  BrowserTopbar: () => null,
}));

vi.mock("./settings/settings", () => ({
  Settings: () => <div>Settings page</div>,
}));
vi.mock("./integrations/plugins", () => ({
  Plugins: () => <div>Plugins page</div>,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const container = document.createElement("div");
let root!: ReturnType<typeof createRoot>;

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  fixture.canNavigate = true;
  fixture.conversations = [];
  fixture.emit = undefined;
  fixture.emitError = undefined;
  fixture.request.mockReset();
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
});

it("groups projects above recent chats while leaving sidebar actions outside the shared scroll region", async () => {
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history"),
    streamThread("two", "two-chat", "Two history"),
  ]);
  const region = container.querySelector(".sidebar-scroll")!;
  expect(container.querySelectorAll(".sidebar-scroll")).toHaveLength(1);
  const projects = region.querySelector("#sidebar-projects-list")!;
  const recent = region.querySelector("#sidebar-recent-list")!;
  expect(
    projects.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  for (const selector of [
    ".brand",
    ".new-chat-button",
    ".plugins-button",
    ".settings-footer",
  ]) {
    expect(container.querySelector(selector)).not.toBeNull();
    expect(region.contains(container.querySelector(selector))).toBe(false);
  }
  const projectToggle = region.querySelector<HTMLButtonElement>(
    '[aria-controls="sidebar-projects-list"]',
  )!;
  await act(async () => projectToggle.click());
  expect(projects.hasAttribute("hidden")).toBe(true);
  expect(recentTitles()).toEqual(["One history", "Two history"]);
  expect(container.querySelector(".sidebar-scroll")).toBe(region);
  await act(async () => projectToggle.click());
  expect(projects.hasAttribute("hidden")).toBe(false);
});

it("orders recent chats by latest activity and keeps order stable on selection or title changes", async () => {
  fixture.conversations = [
    { id: "one-chat", remoteId: "one-chat", title: "One history" },
  ];
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history", {
      updatedAt: "2026-12-02T00:00:00.000Z",
    }),
    streamThread("two", "two-chat", "Two history", {
      updatedAt: "2026-12-03T00:00:00.000Z",
    }),
  ]);
  expect(recentTitles()).toEqual(["Two history", "One history"]);
  const one = [
    ...container.querySelectorAll<HTMLButtonElement>(".chat-select"),
  ].find((entry) => entry.textContent === "One history")!;
  await act(async () => one.click());
  expect(recentTitles()).toEqual(["Two history", "One history"]);

  fixture.conversations = [
    { id: "one-chat", remoteId: "one-chat", title: "Renamed in runtime" },
  ];
  await act(async () => root.render(<App />));
  expect(recentTitles()).toEqual(["Two history", "One history"]);
  await emitCatalog(
    [
      streamThread("one", "one-chat", "One history", {
        updatedAt: "2026-12-04T00:00:00.000Z",
      }),
      streamThread("two", "two-chat", "Two history", {
        updatedAt: "2026-12-03T00:00:00.000Z",
      }),
    ],
    { version: 2 },
  );
  expect(recentTitles()).toEqual(["One history", "Two history"]);
});

it("includes an older active chat in the recent limit and falls back to creation time", async () => {
  await render();
  await emitCatalog(
    Array.from({ length: 32 }, (_, index) =>
      streamThread("one", `chat-${index}`, `Chat ${index}`, {
        createdAt: new Date(index * 1000).toISOString(),
        updatedAt: new Date((index === 0 ? 40 : index) * 1000).toISOString(),
      }),
    ),
  );
  expect(recentTitles()).toHaveLength(30);
  expect(recentTitles().slice(0, 3)).toEqual(["Chat 0", "Chat 31", "Chat 30"]);
  expect(recentTitles()).not.toContain("Chat 1");
  expect(recentTitles()).not.toContain("Chat 2");
  expect(
    [...container.querySelectorAll(".project-thread-list .project-thread")].map(
      (entry) => entry.textContent,
    ),
  ).toEqual(["Chat 0", "Chat 31", "Chat 30", "Chat 29", "Chat 28"]);
});

async function render() {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<App />));
}

const recentTitles = () =>
  [...container.querySelectorAll("#sidebar-recent-list .chat-select")].map(
    (entry) => entry.textContent,
  );

it("keeps catalog sessions visible while the current runtime list is empty", async () => {
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history"),
    streamThread("two", "two-chat", "Two history"),
  ]);
  expect(recentTitles().sort()).toEqual(["One history", "Two history"]);
  expect(
    container.querySelector(".project-thread-list")?.textContent,
  ).toContain("One history");
});

it("retains loaded sessions while switching projects", async () => {
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history"),
    streamThread("two", "two-chat", "Two history"),
  ]);
  expect(recentTitles().sort()).toEqual(["One history", "Two history"]);
  const other = [
    ...container.querySelectorAll<HTMLButtonElement>(".chat-select"),
  ].find((entry) => entry.textContent === "Two history")!;
  await act(async () => other.click());
  expect(recentTitles().sort()).toEqual(["One history", "Two history"]);
});

it("keeps a deleted catalog session hidden after late snapshots and project switches", async () => {
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history"),
    streamThread("two", "two-chat", "Two history"),
  ]);
  const row = [
    ...container.querySelectorAll("#sidebar-recent-list .chat-item"),
  ].find(
    (entry) =>
      entry.querySelector(".chat-select")?.textContent === "One history",
  )!;
  await act(async () =>
    row.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    ),
  );
  await act(async () =>
    document.body
      .querySelector<HTMLButtonElement>(".chat-context-menu .danger-menu-item")!
      .click(),
  );
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>(
        ".confirm-dialog[open] .confirm-danger",
      )!
      .click(),
  );
  expect(fixture.request).toHaveBeenCalledWith(
    "/pi/threads/one-chat",
    expect.objectContaining({ method: "DELETE" }),
  );
  expect(recentTitles()).toEqual(["Two history"]);
  expect(container.querySelector(".confirm-dialog[open]")).toBeNull();

  // A late snapshot still containing the deleted chat must not restore it.
  await emitCatalog(
    [
      streamThread("one", "one-chat", "One history"),
      streamThread("two", "two-chat", "Two history"),
    ],
    { version: 2 },
  );
  expect(recentTitles()).toEqual(["Two history"]);
  expect(
    container.querySelector(".project-thread-list")?.textContent,
  ).not.toContain("One history");

  fixture.conversations = [
    { id: "one-chat", remoteId: "one-chat", title: "One history" },
  ];
  await act(async () => root.render(<App />));
  expect(recentTitles()).toEqual(["Two history"]);
  fixture.conversations = [];
  await act(async () => root.render(<App />));
  const project = container.querySelector<HTMLButtonElement>(".project-item")!;
  await act(async () => project.click());
  await act(async () => project.click());
  expect(
    container.querySelector(".project-thread-list")?.textContent,
  ).not.toContain("One history");
});

it("shows a load error banner without clearing cached rows", async () => {
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history"),
    streamThread("two", "two-chat", "Two history"),
  ]);
  await act(async () => fixture.emitError?.(true));
  expect(recentTitles().sort()).toEqual(["One history", "Two history"]);
  expect(container.querySelector(".sidebar-load-error")).not.toBeNull();
  await emitCatalog(
    [
      streamThread("one", "one-chat", "One history"),
      streamThread("two", "two-chat", "Two history"),
    ],
    { version: 2 },
  );
  expect(container.querySelector(".sidebar-load-error")).toBeNull();
});

async function renderSidebarPreview() {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One history"),
    streamThread("two", "two-chat", "Two history"),
  ]);
  await clickSidebar(".collapse-sidebar");
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".sidebar-edge")!.focus(),
  );
  expect(container.querySelector<HTMLElement>(".sidebar")!.hidden).toBe(false);
}

async function clickSidebar(selector: string) {
  await act(async () =>
    container.querySelector<HTMLButtonElement>(selector)!.click(),
  );
}

it.each([
  ["top-level new chat", ".new-chat-button"],
  ["project new chat", ".project-actions > button:nth-child(2)"],
  ["recent chat", ".chat-select"],
  ["project chat", ".project-thread"],
  ["plugins", ".plugins-button"],
  ["settings", ".settings-button"],
])(
  "dismisses only the preview when navigating with %s",
  async (_name, selector) => {
    await renderSidebarPreview();
    await clickSidebar(selector);
    expect(container.querySelector<HTMLElement>(".sidebar")!.hidden).toBe(true);

    await act(async () =>
      container.querySelector<HTMLButtonElement>(".sidebar-edge")!.focus(),
    );
    await clickSidebar(".collapse-sidebar");
    await clickSidebar(selector);
    expect(container.querySelector<HTMLElement>(".sidebar")!.hidden).toBe(
      false,
    );
    expect(container.querySelector(".sidebar-edge")).toBeNull();
  },
);

it.each([
  ".chat-select",
  ".project-thread",
  ".project-actions > button:nth-child(2)",
])(
  "keeps the preview open when navigation is blocked for %s",
  async (selector) => {
    await renderSidebarPreview();
    fixture.canNavigate = false;
    await clickSidebar(selector);
    expect(container.querySelector<HTMLElement>(".sidebar")!.hidden).toBe(
      false,
    );
  },
);

it("keeps project disclosures and menus inside the preview usable", async () => {
  await renderSidebarPreview();
  await clickSidebar(".project-item");
  expect(container.querySelector(".project-thread")).toBeNull();
  expect(container.querySelector<HTMLElement>(".sidebar")!.hidden).toBe(false);
  await clickSidebar(".project-item");
  expect(container.querySelector(".project-thread")).not.toBeNull();
  await clickSidebar(".project-actions [aria-haspopup=menu]");
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  expect(container.querySelector<HTMLElement>(".sidebar")!.hidden).toBe(false);
});

it("shows a running indicator on a collapsed project row when any child session is running", async () => {
  await render();
  await emitCatalog([
    streamThread("one", "one-chat", "One running", { status: "running" }),
  ]);
  const projectButton = container.querySelector<HTMLButtonElement>(
    ".project-row .project-item",
  )!;
  expect(projectButton.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector(".project-running-indicator")).toBeNull();

  await act(async () => projectButton.click());
  expect(projectButton.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector(".project-running-indicator")).not.toBeNull();

  await emitCatalog([
    streamThread("one", "one-chat", "One running", { status: "idle" }),
  ]);
  expect(container.querySelector(".project-running-indicator")).toBeNull();
});
