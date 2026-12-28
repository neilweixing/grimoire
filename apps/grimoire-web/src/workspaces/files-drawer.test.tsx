// @vitest-environment happy-dom
// @vitest-environment-options {"happyDOM":{"settings":{"disableIframePageLoading":true}}}
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/i18n";
import { UserPreferencesProvider } from "../settings/preferences";
import { writeClipboardText } from "../desktop/clipboard";
import { FilesPanel } from "./files-drawer";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../shared/api/api", () => ({
  api: apiMock,
}));
vi.mock("../desktop/clipboard", () => ({
  writeClipboardText: vi.fn(),
}));
vi.mock("../chat/highlight-code", () => ({
  highlightCode: vi.fn(async (code: string) =>
    code.split(/\r?\n/).map((line) => [{ content: line, color: "#111111" }]),
  ),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const copy = vi.mocked(writeClipboardText);

let container: HTMLDivElement;
let root: Root;
const createdUrls: string[] = [];
const revokedUrls: string[] = [];

beforeEach(() => {
  apiMock.mockReset();
  copy.mockReset();
  createdUrls.length = 0;
  revokedUrls.length = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:mock-${createdUrls.length + 1}`;
    createdUrls.push(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revokedUrls.push(url);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("binary-data", { status: 200 })),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupMockApi() {
  apiMock.mockImplementation(async (path: string) => {
    if (path.startsWith("/pi/workspaces/default/files/tree")) {
      const url = new URL(path, "http://localhost");
      const dir = url.searchParams.get("path") ?? "";
      if (!dir) {
        return {
          folder: "/project",
          path: "",
          truncated: false,
          entries: [
            { name: "src", path: "src", type: "directory", size: null },
            { name: "README.md", path: "README.md", type: "file", size: 22 },
            { name: "logo.png", path: "logo.png", type: "file", size: 128 },
            { name: "guide.pdf", path: "guide.pdf", type: "file", size: 512 },
          ],
        };
      }
      if (dir === "src") {
        return {
          folder: "/project",
          path: "src",
          truncated: false,
          entries: [
            {
              name: "index.ts",
              path: "src/index.ts",
              type: "file",
              size: 24,
            },
          ],
        };
      }
    }
    if (path.startsWith("/pi/workspaces/default/files/content")) {
      const url = new URL(path, "http://localhost");
      const filePath = url.searchParams.get("path");
      if (filePath === "src/index.ts") {
        return {
          folder: "/project",
          path: "src/index.ts",
          name: "index.ts",
          kind: "text",
          mimeType: "text/plain",
          language: "typescript",
          size: 24,
          content: "export const a = 1;\nconst b = 2;",
          tooLarge: false,
          truncated: false,
        };
      }
      if (filePath === "README.md") {
        return {
          folder: "/project",
          path: "README.md",
          name: "README.md",
          kind: "markdown",
          mimeType: "text/markdown",
          language: "markdown",
          size: 22,
          content:
            "# Hello World\n\n[Source](src/index.ts) [Bad](https://user:pass@example.com/)",
          tooLarge: false,
          truncated: false,
        };
      }
      if (filePath === "logo.png") {
        return {
          folder: "/project",
          path: "logo.png",
          name: "logo.png",
          kind: "image",
          mimeType: "image/png",
          language: null,
          size: 128,
          content: null,
          tooLarge: false,
          truncated: false,
        };
      }
      if (filePath === "guide.pdf") {
        return {
          folder: "/project",
          path: "guide.pdf",
          name: "guide.pdf",
          kind: "pdf",
          mimeType: "application/pdf",
          language: null,
          size: 512,
          content: null,
          tooLarge: false,
          truncated: false,
        };
      }
    }
    if (path.startsWith("/pi/workspaces/default/files/search")) {
      return {
        folder: "/project",
        query: "index",
        truncated: false,
        entries: [
          { name: "index.ts", path: "src/index.ts", type: "file", size: 24 },
        ],
      };
    }
    throw new Error(`Unexpected API call: ${path}`);
  });
}

async function renderPanel(onPreviewOpenChange = vi.fn()) {
  await act(async () =>
    root.render(
      <UserPreferencesProvider
        initial={{
          failed: false,
          preferences: {
            language: "zh",
            appearance: "light",
            ignoreCertificateErrors: false,
            cacheCleanupDays: 7,
            defaultPermissionMode: "workspace",
          },
        }}
      >
        <I18nProvider>
          <FilesPanel
            active
            workspaceId="default"
            primaryFolder="/project"
            onPreviewOpenChange={onPreviewOpenChange}
          />
        </I18nProvider>
      </UserPreferencesProvider>,
    ),
  );
  return onPreviewOpenChange;
}

it("shows only the file tree by default, expands directories lazily, opens code without Ask Agent, and closes back to tree-only", async () => {
  setupMockApi();
  copy.mockResolvedValue(undefined);
  const onPreviewOpenChange = await renderPanel();

  await vi.waitFor(() => {
    expect(container.querySelector('[role="tree"]')).not.toBeNull();
  });
  expect(container.querySelector(".files-preview-pane")).toBeNull();
  expect(onPreviewOpenChange).toHaveBeenCalledWith(false);

  const srcItem = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'),
  ].find((el) => el.textContent?.includes("src"))!;
  await act(async () => srcItem.click());

  await vi.waitFor(() => {
    expect(container.textContent).toContain("index.ts");
  });

  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("files-panel")) {
        return new DOMRect(0, 0, 280, 600);
      }
      return originalRect.call(this);
    });
  try {
    const indexItem = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'),
    ].find((el) => el.textContent?.includes("index.ts"))!;
    await act(async () => indexItem.click());

    await vi.waitFor(() => {
      expect(container.querySelector(".files-preview-pane")).not.toBeNull();
      expect(container.textContent).toContain("export const a = 1;");
    });
    // First click from compact 280px mode on desktop must keep the file tree visible.
    expect(container.querySelector(".files-tree-pane")).not.toBeNull();
  } finally {
    rectSpy.mockRestore();
  }
  expect(onPreviewOpenChange).toHaveBeenLastCalledWith(true);
  expect(container.textContent).not.toContain("问 Agent");
  expect(container.textContent).not.toContain("Ask Agent");

  const copyContentBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label="复制内容"]',
  )!;
  await act(async () => copyContentBtn.click());
  expect(copy).toHaveBeenCalledWith("export const a = 1;\nconst b = 2;");

  const closeBtn = container.querySelector<HTMLButtonElement>(
    ".files-preview-close",
  )!;
  await act(async () => closeBtn.click());
  expect(container.querySelector(".files-preview-pane")).toBeNull();
  expect(onPreviewOpenChange).toHaveBeenLastCalledWith(false);
});

it("renders Markdown preview with Preview/Source toggle", async () => {
  setupMockApi();
  await renderPanel();

  await vi.waitFor(() => {
    expect(container.textContent).toContain("README.md");
  });
  const mdItem = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'),
  ].find((el) => el.textContent?.includes("README.md"))!;
  await act(async () => mdItem.click());

  await vi.waitFor(() => {
    expect(container.querySelector(".markdown h1")?.textContent).toBe(
      "Hello World",
    );
  });

  const sourceTab = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ].find((el) => el.textContent === "源码")!;
  await act(async () => sourceTab.click());
  expect(container.querySelector(".markdown")).toBeNull();
  expect(container.textContent).toContain("# Hello World");

  const previewTab = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ].find((el) => el.textContent === "预览")!;
  await act(async () => previewTab.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector(".markdown")).not.toBeNull();
  });

  // Credentialed external URL must be prevented without opening a window.
  const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    const badLink = container.querySelector<HTMLAnchorElement>(
      'a[href^="https://"]',
    )!;
    const badEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    await act(async () => {
      badLink.dispatchEvent(badEvent);
    });
    expect(badEvent.defaultPrevented).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
  } finally {
    openSpy.mockRestore();
  }

  // Relative Markdown link must prevent main-window navigation and open inside preview.
  const relLink = container.querySelector<HTMLAnchorElement>(
    'a[href="src/index.ts"]',
  )!;
  const relEvent = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  await act(async () => {
    relLink.dispatchEvent(relEvent);
  });
  expect(relEvent.defaultPrevented).toBe(true);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).toContain("export const a = 1;");
  });
});

it("renders images directly from /files/raw to preserve CSP sandbox and PDFs via revocable blob URLs", async () => {
  setupMockApi();
  await renderPanel();

  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).toContain("logo.png");
  });
  const imgItem = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'),
  ].find((el) => el.textContent?.includes("logo.png"))!;
  await act(async () => imgItem.click());

  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/pi/workspaces/default/files/raw?path=logo.png&rev=0",
    );
  });
  expect(createdUrls).toHaveLength(0);

  // Broken image load falls back to error + Retry UI.
  await act(async () => {
    container.querySelector("img")!.dispatchEvent(new Event("error"));
  });
  expect(container.textContent).toContain("无法加载文件预览。");
  const retryImg = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "重试",
  )!;
  await act(async () => retryImg.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/pi/workspaces/default/files/raw?path=logo.png&rev=1",
    );
  });

  const pdfItem = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'),
  ].find((el) => el.textContent?.includes("guide.pdf"))!;
  await act(async () => pdfItem.click());

  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe(
      "blob:mock-1",
    );
  });

  await act(async () =>
    container.querySelector<HTMLButtonElement>(".files-preview-close")!.click(),
  );
  expect(revokedUrls).toContain("blob:mock-1");
});

it("shows inline retry when a subdirectory fails to load and displays subdirectory truncation notices", async () => {
  let failSubdir = true;
  apiMock.mockImplementation(async (path: string) => {
    if (path === "/pi/workspaces/default/files/tree") {
      return {
        folder: "/project",
        path: "",
        truncated: false,
        entries: [{ name: "big", path: "big", type: "directory", size: null }],
      };
    }
    if (path.includes("path=big")) {
      if (failSubdir) throw new Error("boom");
      return {
        folder: "/project",
        path: "big",
        truncated: true,
        entries: [{ name: "a.ts", path: "big/a.ts", type: "file", size: 10 }],
      };
    }
    throw new Error(`Unexpected API call: ${path}`);
  });
  await renderPanel();

  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).toContain("big");
  });
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[role="treeitem"]')!.click(),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).toContain("无法加载工作区文件。");
  });

  failSubdir = false;
  const retryBtn = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "重试",
  )!;
  await act(async () => retryBtn.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).toContain("a.ts");
    expect(container.textContent).toContain("仅展示前 1 项。");
  });
});

it("searches files via API and opens a clicked search match", async () => {
  setupMockApi();
  vi.useFakeTimers();
  try {
    await renderPanel();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[role="tree"]')).not.toBeNull();

    const input = container.querySelector<HTMLInputElement>(
      'input[placeholder="搜索文件..."]',
    )!;
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      nativeSetter.call(input, "index");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(container.querySelector('[role="option"]')?.textContent).toContain(
      "index.ts",
    );

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[role="option"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector(".files-preview-pane")).not.toBeNull();
    expect(container.textContent).toContain("export const a = 1;");
  } finally {
    vi.useRealTimers();
  }
});
