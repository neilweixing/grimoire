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
