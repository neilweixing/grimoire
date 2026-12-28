// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrowserTopbar } from "./browser-drawer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
  vi.unstubAllGlobals();
});

it("keeps the overview close to the right edge with a viewport inset when resized", async () => {
  vi.stubGlobal("innerWidth", 1024);
  vi.stubGlobal("innerHeight", 700);
  await act(async () => root.render(topbar()));
  const trigger =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        left: 938,
        right: 970,
        top: 8,
        bottom: 40,
        width: 32,
        height: 32,
      }) as DOMRect,
  );
  await act(async () => trigger.click());
  const panel = container.querySelector<HTMLElement>(".overview-menu")!;
  expect(panel.style.left).toBe("760px");
  expect(panel.style.top).toBe("48px");
  expect(panel.style.maxHeight).toBe("640px");

  vi.stubGlobal("innerWidth", 900);
  await act(async () => window.dispatchEvent(new Event("resize")));
  expect(panel.style.left).toBe("636px");

  vi.stubGlobal("innerWidth", 240);
  vi.stubGlobal("innerHeight", 90);
  await act(async () => window.dispatchEvent(new Event("resize")));
  expect(panel.style.left).toBe("12px");
  expect(panel.style.maxHeight).toBe("30px");
});

const topbar = (title?: string) => (
  <BrowserTopbar
    open
    title={title}
    changesSummary={{ isRepo: true, files: 0, additions: 0, deletions: 0 }}
    onToggle={() => {}}
    onToggleChanges={() => {}}
  />
);

it("keeps the project name in the open overview in sync without moving focus", async () => {
  const render = (projectName?: string) => (
    <BrowserTopbar
      open={false}
      projectName={projectName}
      title="Current task"
      onToggle={() => {}}
      onToggleChanges={() => {}}
    />
  );
  await act(async () => root.render(render("grimoire")));
  const trigger =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  await act(async () =>
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    ),
  );
  const review = container.querySelector(".overview-review-item");
  const project = () => container.querySelector(".overview-project span");
  expect(project()?.textContent).toBe("grimoire");
  expect(document.activeElement).toBe(review);
  expect(container.querySelector(".overview-project button")).toBeNull();

  for (const name of ["另一个项目", "datapilot-studio-cloud-workspace"]) {
    await act(async () => root.render(render(name)));
    expect(project()?.textContent).toBe(name);
    expect(project()?.getAttribute("title")).toBe(name);
    expect(document.activeElement).toBe(review);
    expect(container.querySelector(".session-title")?.textContent).toBe(
      "Current task",
    );
  }
  await act(async () => root.render(render()));
  expect(container.querySelector(".overview-project")).toBeNull();
  expect(container.querySelector(".overview-menu")).not.toBeNull();
});

it("shows the current session title in the leading topbar area", async () => {
  await act(async () => root.render(topbar("Investigate build failure")));
  const label = container.querySelector(".session-title");
  expect(label?.textContent).toBe("Investigate build failure");
  expect(label?.getAttribute("title")).toBe("Investigate build failure");
  expect(container.querySelector(".topbar-drag")?.contains(label!)).toBe(true);
  expect(container.querySelector(".overview-toggle")).not.toBeNull();
});

it("hides the trailing overview and browser actions while keeping the leading area", async () => {
  const render = (hideActions: boolean) => (
    <BrowserTopbar
      open={false}
      title="Current task"
      onToggle={() => {}}
      onToggleChanges={() => {}}
      hideActions={hideActions}
    />
  );
  await act(async () => root.render(render(false)));
  expect(container.querySelector(".overview-toggle")).not.toBeNull();
  expect(container.querySelector(".browser-toggle")).not.toBeNull();
  await act(async () => root.render(render(true)));
  expect(container.querySelector(".overview-toggle")).toBeNull();
  expect(container.querySelector(".browser-toggle")).toBeNull();
  expect(container.querySelector(".session-title")?.textContent).toBe(
    "Current task",
  );
  await act(async () => root.render(render(false)));
  expect(container.querySelector(".overview-toggle")).not.toBeNull();
  expect(container.querySelector(".browser-toggle")).not.toBeNull();
});

it("retains an expand button when the sidebar is hidden", async () => {
  const onExpand = vi.fn();
  await act(async () =>
    root.render(
      <BrowserTopbar
        open={false}
        onToggle={() => {}}
        onExpandSidebar={onExpand}
      />,
    ),
  );
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>(".desktop-sidebar-toggle")!
      .click(),
  );
  expect(onExpand).toHaveBeenCalledOnce();
  await act(async () => root.render(topbar()));
  expect(container.querySelector(".desktop-sidebar-toggle")).toBeNull();
});

it("updates the title when the active session changes or has none yet", async () => {
  await act(async () => root.render(topbar("First task")));
  await act(async () => root.render(topbar("Second task")));
  expect(container.querySelector(".session-title")?.textContent).toBe(
    "Second task",
  );
  await act(async () => root.render(topbar(undefined)));
  expect(container.querySelector(".session-title")).toBeNull();
  expect(container.querySelector(".topbar-drag")).not.toBeNull();
});

it("opens once when execution starts without moving focus and respects dismissal until the next run", async () => {
  const onOpen = vi.fn();
  const render = (isRunning: boolean, sessionId = "first") => (
    <>
      <input aria-label="Draft" />
      <BrowserTopbar
        open={false}
        onToggle={() => {}}
        onToggleChanges={() => {}}
        onOverviewOpen={onOpen}
        sessionId={sessionId}
        isRunning={isRunning}
      />
    </>
  );
  await act(async () => root.render(render(false)));
  const input = container.querySelector("input")!;
  input.focus();
  expect(container.querySelector(".overview-menu")).toBeNull();
  await act(async () => root.render(render(true)));
  expect(container.querySelector(".overview-review-item")).not.toBeNull();
  expect(document.activeElement).toBe(input);
  expect(onOpen).toHaveBeenCalledTimes(1);

  await act(async () => {
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".overview-toggle")!.click(),
  );
  expect(container.querySelector(".overview-menu")).toBeNull();
  await act(async () => root.render(render(true)));
  expect(container.querySelector(".overview-menu")).toBeNull();
  await act(async () => root.render(render(false)));
  await act(async () => root.render(render(true)));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  expect(onOpen).toHaveBeenCalledTimes(2);

  await act(async () => root.render(render(false, "second")));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  await act(async () => root.render(render(true, "third")));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  expect(onOpen).toHaveBeenCalledTimes(2);
  await act(async () => root.render(render(false, "third")));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
});

it("closes only through the overview button while keeping focus changes, Escape and Review usable", async () => {
  const onReview = vi.fn();
  const onHeightChange = vi.fn();
  await act(async () =>
    root.render(
      <>
        <input />
        <BrowserTopbar
          open={false}
          onToggle={() => {}}
          onToggleChanges={onReview}
          onOverviewHeightChange={onHeightChange}
        />
      </>,
    ),
  );
  const trigger =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  await act(async () =>
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    ),
  );
  expect(document.activeElement).toBe(
    container.querySelector(".overview-review-item"),
  );
  const input = container.querySelector("input")!;
  await act(async () => {
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    input.focus();
  });
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  await act(async () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    ),
  );
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  expect(document.activeElement).toBe(input);
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>(".overview-review-item")!
      .click(),
  );
  expect(onReview).toHaveBeenCalledOnce();
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  await act(async () => trigger.click());
  expect(container.querySelector(".overview-menu")).toBeNull();
  expect(onHeightChange).toHaveBeenLastCalledWith(null);
});

it("renders multi-folder Git rows with fixed diff counts, marquee on overflow hover, and folder review selection", async () => {
  const onReview = vi.fn();
  await act(async () =>
    root.render(
      <BrowserTopbar
        open={false}
        projectName="workspace-bundle"
        changesFolders={[
          {
            folder: "/work/cervo-aws-skills",
            name: "cervo-aws-skills",
            isRepo: true,
            branch: "codex/ingestion-single-table-fastpath-skill",
            truncated: false,
            summary: { files: 3, additions: 7560, deletions: 673 },
            files: [],
          },
          {
            folder: "/work/daro-web",
            name: "daro-web",
            isRepo: true,
            branch: "main",
            truncated: false,
            summary: { files: 0, additions: 0, deletions: 0 },
            files: [],
          },
          {
            folder: "/work/notes",
            name: "notes",
            isRepo: false,
            branch: null,
            truncated: false,
            summary: { files: 0, additions: 0, deletions: 0 },
            files: [],
          },
        ]}
        onToggle={() => {}}
        onToggleChanges={onReview}
      />,
    ),
  );
  const trigger =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  await act(async () =>
    trigger.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1 }),
    ),
  );

  const rows = container.querySelectorAll(".overview-folder-item");
  expect(rows).toHaveLength(3);
  expect(rows[0]!.textContent).toContain("cervo-aws-skills");
  expect(rows[0]!.textContent).toContain(
    "codex/ingestion-single-table-fastpath-skill",
  );
  expect(rows[0]!.textContent).toContain("+7560");
  expect(rows[0]!.textContent).toContain("−673");

  // Clean Git repo omits diff counts
  expect(rows[1]!.textContent).toContain("daro-web · main");
  expect(rows[1]!.textContent).not.toContain("+");
  expect(rows[1]!.textContent).not.toContain("无变更");

  // Non-Git folder renders as clickable button with concise badge
  expect(rows[2]!.tagName).toBe("BUTTON");
  expect(rows[2]!.textContent).toContain("notes");
  expect(rows[2]!.textContent).toContain("非 Git");

  // Marquee activates on focus/hover only when overflowing
  const outer = rows[0]!.querySelector<HTMLElement>("[title]")!;
  const inner = outer.firstElementChild as HTMLElement;
  const clientWidthSpy = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.textContent?.includes("cervo-aws-skills") ? 120 : 160;
    });
  const scrollWidthSpy = vi
    .spyOn(Element.prototype, "scrollWidth", "get")
    .mockImplementation(function (this: Element) {
      return this.textContent?.includes("cervo-aws-skills") ? 320 : 100;
    });

  await act(async () => {
    rows[0]!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  expect(outer.dataset.marquee).toBe("true");
  expect(inner.style.getPropertyValue("--marquee-offset")).toBe("-200px");

  await act(async () => {
    rows[0]!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(outer.dataset.marquee).toBeUndefined();

  // Short text that fits does not start marquee animation
  const shortOuter = rows[1]!.querySelector<HTMLElement>("[title]")!;
  await act(async () => {
    rows[1]!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  expect(shortOuter.dataset.marquee).toBeUndefined();

  clientWidthSpy.mockRestore();
  scrollWidthSpy.mockRestore();

  await act(async () => (rows[0] as HTMLButtonElement).click());
  expect(onReview).toHaveBeenCalledWith("/work/cervo-aws-skills");
});

it("renders compact icon-based usage metrics and real context progress bar inside the overview group", async () => {
  await act(async () =>
    root.render(
      <BrowserTopbar
        open={false}
        projectName="data-pilot"
        metrics={{
          totalTokens: 9_500_000,
          latestCacheHitRate: 0.918,
          contextUsedPercent: 34.5,
        }}
        onToggle={() => {}}
        onToggleChanges={() => {}}
      />,
    ),
  );
  const trigger =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  await act(async () =>
    trigger.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1 }),
    ),
  );

  const metrics = container.querySelector(".overview-metrics")!;
  expect(metrics).not.toBeNull();
  expect(metrics.textContent).toContain("9.5M");
  expect(metrics.textContent).toContain("91.8%");
  expect(metrics.textContent).toContain("34.5%");

  const progress = metrics.querySelector<HTMLElement>('[role="progressbar"]')!;
  expect(progress.getAttribute("aria-valuenow")).toBe("34.5");
  expect(
    progress
      .querySelector("circle[stroke-dasharray]")
      ?.getAttribute("stroke-dasharray"),
  ).toBe("34.5 100");

  // Unknown metrics render placeholders with empty ring
  await act(async () =>
    root.render(
      <BrowserTopbar
        open={false}
        projectName="data-pilot"
        metrics={{
          totalTokens: null,
          latestCacheHitRate: null,
          contextUsedPercent: null,
        }}
        onToggle={() => {}}
        onToggleChanges={() => {}}
      />,
    ),
  );
  expect(metrics.textContent).toContain("—");
  expect(progress.getAttribute("aria-valuenow")).toBeNull();
  expect(progress.querySelector("circle[stroke-dasharray]")).toBeNull();

  // Token and cache hit tiles expose role="group" for screen readers
  expect(metrics.querySelectorAll('[role="group"]')).toHaveLength(2);
});

it("does not hide/re-show popover when folders load, and focuses first non-Git folder on ArrowDown", async () => {
  const showSpy = HTMLElement.prototype.showPopover as ReturnType<typeof vi.fn>;
  const hideSpy = HTMLElement.prototype.hidePopover as ReturnType<typeof vi.fn>;
  const render = (
    folders: Parameters<typeof BrowserTopbar>[0]["changesFolders"],
  ) => (
    <BrowserTopbar
      open={false}
      projectName="notes-only"
      changesFolders={folders}
      onToggle={() => {}}
      onToggleChanges={() => {}}
    />
  );

  await act(async () => root.render(render([])));
  const trigger =
    container.querySelector<HTMLButtonElement>(".overview-toggle")!;
  await act(async () =>
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    ),
  );
  expect(showSpy).toHaveBeenCalledTimes(1);
  expect(hideSpy).toHaveBeenCalledTimes(0);

  await act(async () =>
    root.render(
      render([
        {
          folder: "/work/notes",
          name: "notes",
          isRepo: false,
          branch: null,
          truncated: false,
          summary: { files: 0, additions: 0, deletions: 0 },
          files: [],
        },
      ]),
    ),
  );
  // Popover must stay open without hide/re-show flicker
  expect(showSpy).toHaveBeenCalledTimes(1);
  expect(hideSpy).toHaveBeenCalledTimes(0);

  // ArrowDown on open non-Git-only panel still focuses the first folder row
  await act(async () =>
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    ),
  );
  expect(document.activeElement).toBe(
    container.querySelector(".overview-folder-item"),
  );
});

it("renders the Files entry inside the Overview panel and invokes onOpenFiles when clicked", async () => {
  const onOpenFiles = vi.fn();
  await act(async () =>
    root.render(
      <BrowserTopbar
        open={false}
        projectName="grimoire"
        onToggle={() => {}}
        onToggleChanges={() => {}}
        onOpenFiles={onOpenFiles}
      />,
    ),
  );
  expect(container.querySelector(".files-toggle")).toBeNull();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".overview-toggle")!.click(),
  );
  expect(container.querySelector(".overview-project button")).toBeNull();
  const filesButton = container.querySelector<HTMLButtonElement>(
    ".overview-files-item",
  )!;
  expect(filesButton).not.toBeNull();
  await act(async () => filesButton.click());
  expect(onOpenFiles).toHaveBeenCalledOnce();
});
