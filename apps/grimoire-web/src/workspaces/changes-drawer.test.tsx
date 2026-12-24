// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceGitStatus } from "@grimoire/core";
import { ChangesPanel } from "./changes-drawer";
import { useWorkspaceGitStatus } from "./git-changes";
import {
  BrowserDrawer,
  BrowserTopbar,
  type WorkbenchTab,
} from "../browser/browser-drawer";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  setText: vi.fn(),
  composerText: "",
  copy: vi.fn(),
}));

vi.mock("../shared/api/api", () => ({ api: mocks.api }));
vi.mock("../desktop/clipboard", () => ({ writeClipboardText: mocks.copy }));
vi.mock("@assistant-ui/react", () => ({
  useAui: () => ({
    composer: {
      getState: () => ({ text: mocks.composerText }),
      setText: mocks.setText,
    },
  }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  try {
    window.localStorage?.clear?.();
  } catch {}
  mocks.composerText = "";
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  mocks.api.mockReset();
  mocks.setText.mockReset();
  mocks.copy.mockReset();
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
});

const sampleStatus: WorkspaceGitStatus = {
  isRepo: true,
  branch: "main",
  truncated: false,
  summary: { files: 2, additions: 3, deletions: 1 },
  files: [
    {
      path: "src/app.ts",
      status: "modified",
      staged: true,
      unstaged: true,
      additions: 2,
      deletions: 1,
      binary: false,
    },
    {
      path: "assets/logo.bin",
      status: "untracked",
      staged: false,
      unstaged: true,
      additions: null,
      deletions: null,
      binary: true,
    },
  ],
  folders: [],
};

it("renders changed files, loads diffs, switches between unified and split views, and fills composer on Ask Agent", async () => {
  mocks.api.mockImplementation(async (url: string) => {
    if (url.includes("src%2Fapp.ts")) {
      return {
        path: "src/app.ts",
        status: "modified",
        scope: "all",
        patch:
          "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 20;\n+const c = 30;\n",
        binary: false,
        tooLarge: false,
        truncated: false,
      };
    }
    return {
      path: "assets/logo.bin",
      status: "untracked",
      scope: "all",
      patch: "",
      binary: true,
      tooLarge: false,
      truncated: false,
    };
  });
  const onFocusChat = vi.fn();
  await act(async () => {
    root!.render(
      <ChangesPanel
        active
        workspaceId="default"
        status={sampleStatus}
        loading={false}
        error={false}
        revision={1}
        onRefresh={() => {}}
        onFocusChat={onFocusChat}
      />,
    );
  });

  expect(container.textContent).toContain("src/app.ts");
  expect(container.textContent).toContain("const b = 20;");
  expect(container.querySelectorAll("[data-diff-side]")).toHaveLength(0);

  const layoutButton = container.querySelector<HTMLButtonElement>(
    "button[aria-pressed]",
  )!;
  await act(async () => layoutButton.click());
  expect(container.querySelectorAll("[data-diff-side]")).toHaveLength(2);

  const askButton = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("问 Agent"),
  )!;
  await act(async () => askButton.click());
  expect(mocks.setText).toHaveBeenCalledWith(
    expect.stringContaining("src/app.ts"),
  );
  expect(onFocusChat).toHaveBeenCalledTimes(1);

  const options =
    container.querySelectorAll<HTMLButtonElement>("[role='option']");
  await act(async () => options[1]!.click());
  expect(container.textContent).toContain("二进制文件");
});

it("shows clean workspace and non-Git empty states", async () => {
  await act(async () => {
    root!.render(
      <ChangesPanel
        active
        workspaceId="default"
        status={{
          isRepo: true,
          branch: "main",
          truncated: false,
          summary: { files: 0, additions: 0, deletions: 0 },
          files: [],
          folders: [],
        }}
        loading={false}
        error={false}
        revision={1}
        onRefresh={() => {}}
      />,
    );
  });
  expect(container.textContent).toContain("工作区无变更");
  expect(container.textContent).toContain("main");

  await act(async () => {
    root!.render(
      <ChangesPanel
        active
        workspaceId="default"
        status={{
          isRepo: false,
          branch: null,
          truncated: false,
          summary: { files: 0, additions: 0, deletions: 0 },
          files: [],
          folders: [],
        }}
        loading={false}
        error={false}
        revision={2}
        onRefresh={() => {}}
      />,
    );
  });
  expect(container.textContent).toContain("不是 Git 仓库");
});

it("supports multi-tab workbench drawer with Changes tab, adding browser tabs, and closing tabs", async () => {
  mocks.api.mockResolvedValue({
    path: "src/app.ts",
    status: "modified",
    scope: "all",
    patch: "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-old\n+new\n",
    binary: false,
    tooLarge: false,
    truncated: false,
  });

  function WorkbenchFixture() {
    const [open, setOpen] = useState(false);
    const [tabs, setTabs] = useState<WorkbenchTab[]>([]);
    const [activeId, setActiveId] = useState<string | null>(null);
    return (
      <>
        <BrowserTopbar
          open={open}
          changesSummary={{
            isRepo: true,
            files: 2,
            additions: 3,
            deletions: 1,
          }}
          onToggle={() => {
            setTabs((prev) =>
              prev.some((t) => t.id === "main")
                ? prev
                : [...prev, { id: "main", kind: "browser" }],
            );
            setActiveId("main");
            setOpen(true);
          }}
          onToggleChanges={() => {
            setTabs((prev) =>
              prev.some((t) => t.id === "changes")
                ? prev
                : [...prev, { id: "changes", kind: "changes" }],
            );
            setActiveId("changes");
            setOpen(true);
          }}
        />
        <BrowserDrawer
          open={open}
          tabs={tabs}
          activeTabId={activeId}
          onSelectTab={setActiveId}
          onNewTab={() => {
            const id = `tab-${tabs.length + 1}`;
            setTabs((prev) => [...prev, { id, kind: "browser" }]);
            setActiveId(id);
          }}
          onCloseTab={(id) => {
            setTabs((prev) => {
              const next = prev.filter((t) => t.id !== id);
              if (!next.length) {
                setActiveId(null);
                setOpen(false);
              } else if (activeId === id) {
                setActiveId(next[0]!.id);
              }
              return next;
            });
          }}
          onClose={() => setOpen(false)}
          changesCount={2}
          changesContent={
            <ChangesPanel
              active={open && activeId === "changes"}
              workspaceId="default"
              status={sampleStatus}
              loading={false}
              error={false}
              revision={1}
              onRefresh={() => {}}
            />
          }
        />
      </>
    );
  }

  await act(async () => root!.render(<WorkbenchFixture />));
  // Closed: Overview button and right-panel open button are visible
  const overviewButton =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  expect(overviewButton).not.toBeNull();
  expect(container.querySelector(".browser-toggle")).not.toBeNull();

  // Open Overview popover -> shows Review with +3 -1, clicking opens Changes tab
  await act(async () => {
    overviewButton.click();
  });
  const reviewItem = document.querySelector<HTMLElement>(
    ".overview-review-item",
  )!;
  expect(reviewItem).not.toBeNull();
  expect(reviewItem.textContent).toContain("+3");
  expect(reviewItem.textContent).toContain("−1");

  await act(async () => reviewItem.click());
  expect(container.querySelector(".browser-toggle")).toBeNull();
  expect(container.querySelectorAll(".browser-tab")).toHaveLength(1);
  expect(container.textContent).toContain("src/app.ts");

  // Click + to add a new browser tab -> shows classic new-tab URL search input
  const addTabButton = container.querySelector<HTMLButtonElement>(
    "button[aria-label='新标签页']",
  )!;
  await act(async () => addTabButton.click());
  expect(container.querySelectorAll(".browser-tab")).toHaveLength(2);
  expect(container.querySelector(".browser-new-tab")).not.toBeNull();

  // Close the browser tab -> switches back to Changes tab
  const closeTabButtons = container.querySelectorAll<HTMLButtonElement>(
    "button[aria-label='关闭页面']",
  );
  await act(async () => closeTabButtons[1]!.click());
  expect(container.querySelectorAll(".browser-tab")).toHaveLength(1);
  expect(container.textContent).toContain("src/app.ts");
});

it("keeps address input intact on same-URL state updates and does not close drawer on Escape while a menu is open", async () => {
  let stateListener: ((state: any) => void) | undefined;
  const command = vi.fn(async (cmd: any) => ({
    tabId: cmd.tabId || "main",
    url: cmd.url ?? "https://example.com",
    title: "Example",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: false,
    errorCode: "",
    ignoreCertificateErrors: false,
  }));
  (window as any).grimoireDesktop = {
    browser: {
      command,
      onState: (listener: (state: any) => void) => {
        stateListener = listener;
        return () => {
          stateListener = undefined;
        };
      },
      onOpen: () => () => {},
    },
  };
  const onClose = vi.fn();
  try {
    await act(async () => {
      root!.render(
        <>
          <BrowserTopbar
            open
            changesSummary={{
              isRepo: true,
              files: 1,
              additions: 1,
              deletions: 0,
            }}
            onToggle={() => {}}
            onToggleChanges={() => {}}
          />
          <BrowserDrawer
            open
            tabs={[
              { id: "main", kind: "browser" },
              { id: "second", kind: "browser" },
            ]}
            activeTabId="main"
            onClose={onClose}
          />
        </>,
      );
    });

    const input = container.querySelector<HTMLInputElement>(
      "input[aria-label='网页地址']",
    )!;
    expect(input.value).toBe("https://example.com");

    const tabs = container.querySelectorAll('[role="tab"]');
    const snapshot = await command({ action: "state" });
    await act(async () =>
      stateListener?.({ ...snapshot, agentTabId: "second" }),
    );
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]!.hasAttribute("aria-description")).toBe(false);
    expect(tabs[1]!.getAttribute("aria-description")).toContain("Agent");

    // User edits address bar
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(input, "https://typing.local");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("https://typing.local");

    // Same-URL background title/loading update must not overwrite the user's draft
    await act(async () => {
      stateListener?.({
        tabId: "main",
        url: "https://example.com",
        title: "Updated Title",
        loading: true,
        canGoBack: false,
        canGoForward: false,
        error: false,
        errorCode: "",
        ignoreCertificateErrors: false,
      });
    });
    expect(input.value).toBe("https://typing.local");

    expect(tabs[1]!.hasAttribute("aria-description")).toBe(false);

    // Opening Overview menu and pressing Escape must NOT close the drawer
    const overviewButton =
      container.querySelector<HTMLButtonElement>(".overview-toggle")!;
    await act(async () => {
      overviewButton.click();
    });
    expect(
      document.querySelector('.overview-menu[data-state="open"]'),
    ).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    delete (window as any).grimoireDesktop;
  }
});

it("passes the selected folder when loading diffs in a multi-folder project", async () => {
  mocks.api.mockResolvedValue({
    path: "index.ts",
    status: "modified",
    scope: "all",
    patch: "--- a/index.ts\n+++ b/index.ts\n@@ -1,1 +1,1 @@\n-a\n+b\n",
    binary: false,
    tooLarge: false,
    truncated: false,
  });
  const multiStatus: WorkspaceGitStatus = {
    isRepo: true,
    branch: "main",
    truncated: false,
    summary: { files: 2, additions: 4, deletions: 2 },
    files: [],
    folders: [
      {
        folder: "/work/web",
        name: "web",
        isRepo: true,
        branch: "main",
        truncated: false,
        summary: { files: 1, additions: 2, deletions: 1 },
        files: [
          {
            path: "index.ts",
            status: "modified",
            staged: false,
            unstaged: true,
            additions: 2,
            deletions: 1,
            binary: false,
          },
        ],
      },
      {
        folder: "/work/api",
        name: "api",
        isRepo: true,
        branch: "feat/v2",
        truncated: false,
        summary: { files: 1, additions: 2, deletions: 1 },
        files: [
          {
            path: "server.ts",
            status: "modified",
            staged: false,
            unstaged: true,
            additions: 2,
            deletions: 1,
            binary: false,
          },
        ],
      },
    ],
  };

  await act(async () => {
    root!.render(
      <ChangesPanel
        active
        workspaceId="default"
        status={multiStatus}
        selectedFolder="/work/api"
        loading={false}
        error={false}
        revision={1}
        onRefresh={() => {}}
      />,
    );
  });

  expect(container.textContent).toContain("server.ts");
  expect(container.textContent).toContain("feat/v2");
  expect(mocks.api).toHaveBeenCalledWith(
    expect.stringContaining("folder=%2Fwork%2Fapi"),
    expect.anything(),
  );

  // Switching selectedFolder externally resets selectedPath even with same-named files
  const sameNameStatus: WorkspaceGitStatus = {
    ...multiStatus,
    folders: [
      {
        ...multiStatus.folders[0]!,
        files: [
          {
            path: "a.ts",
            status: "modified",
            staged: false,
            unstaged: true,
            additions: 1,
            deletions: 0,
            binary: false,
          },
          {
            path: "shared.ts",
            status: "modified",
            staged: false,
            unstaged: true,
            additions: 1,
            deletions: 0,
            binary: false,
          },
        ],
      },
      {
        ...multiStatus.folders[1]!,
        files: [
          {
            path: "first.ts",
            status: "modified",
            staged: false,
            unstaged: true,
            additions: 1,
            deletions: 0,
            binary: false,
          },
          {
            path: "shared.ts",
            status: "modified",
            staged: false,
            unstaged: true,
            additions: 1,
            deletions: 0,
            binary: false,
          },
        ],
      },
    ],
  };

  await act(async () => {
    root!.render(
      <ChangesPanel
        active
        workspaceId="default"
        status={sameNameStatus}
        selectedFolder="/work/web"
        loading={false}
        error={false}
        revision={1}
        onRefresh={() => {}}
      />,
    );
  });
  const options =
    container.querySelectorAll<HTMLButtonElement>("[role='option']");
  await act(async () => options[1]!.click());
  expect(options[1]!.getAttribute("aria-selected")).toBe("true");

  await act(async () => {
    root!.render(
      <ChangesPanel
        active
        workspaceId="default"
        status={sameNameStatus}
        selectedFolder="/work/api"
        loading={false}
        error={false}
        revision={1}
        onRefresh={() => {}}
      />,
    );
  });
  const nextOptions =
    container.querySelectorAll<HTMLButtonElement>("[role='option']");
  expect(nextOptions[0]!.getAttribute("aria-selected")).toBe("true");
  expect(nextOptions[1]!.getAttribute("aria-selected")).toBe("false");
});

it("refreshes workspace git status when foldersKey changes for the same workspace", async () => {
  mocks.api
    .mockResolvedValueOnce({
      isRepo: true,
      branch: "main",
      truncated: false,
      summary: { files: 0, additions: 0, deletions: 0 },
      files: [],
      folders: [
        {
          folder: "/work/web",
          name: "web",
          isRepo: true,
          branch: "main",
          truncated: false,
          summary: { files: 0, additions: 0, deletions: 0 },
          files: [],
        },
      ],
    })
    .mockResolvedValueOnce({
      isRepo: true,
      branch: "main",
      truncated: false,
      summary: { files: 1, additions: 2, deletions: 0 },
      files: [],
      folders: [
        {
          folder: "/work/web",
          name: "web",
          isRepo: true,
          branch: "main",
          truncated: false,
          summary: { files: 0, additions: 0, deletions: 0 },
          files: [],
        },
        {
          folder: "/work/api",
          name: "api",
          isRepo: true,
          branch: "feat/new",
          truncated: false,
          summary: { files: 1, additions: 2, deletions: 0 },
          files: [],
        },
      ],
    });

  function Harness({ foldersKey }: { foldersKey: string }) {
    const git = useWorkspaceGitStatus("ws-1", {
      active: false,
      refreshSignal: 0,
      foldersKey,
    });
    return (
      <div data-count={git.status?.folders.length ?? 0}>
        {git.status?.folders.map((f) => f.name).join(",")}
      </div>
    );
  }

  await act(async () => {
    root!.render(<Harness foldersKey="/work/web" />);
  });
  expect(container.textContent).toBe("web");

  await act(async () => {
    root!.render(<Harness foldersKey={"/work/web\0/work/api"} />);
  });
  expect(container.textContent).toBe("web,api");
  expect(mocks.api).toHaveBeenCalledTimes(2);
});
