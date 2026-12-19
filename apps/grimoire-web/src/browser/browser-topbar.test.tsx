// @vitest-environment happy-dom
import React, { act } from "react";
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

it("shows the current session title in the leading topbar area", async () => {
  await act(async () => root.render(topbar("Investigate build failure")));
  const label = container.querySelector(".session-title");
  expect(label?.textContent).toBe("Investigate build failure");
  expect(label?.getAttribute("title")).toBe("Investigate build failure");
  expect(container.querySelector(".topbar-drag")?.contains(label!)).toBe(true);
  expect(container.querySelector(".overview-toggle")).not.toBeNull();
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
        workspaceName="Grimoire"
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
  expect(container.querySelector(".overview-menu")?.textContent).toContain(
    "Grimoire",
  );
  expect(document.activeElement).toBe(input);
  expect(onOpen).toHaveBeenCalledTimes(1);

  await act(async () => {
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
  expect(container.querySelector(".overview-menu")).toBeNull();
  await act(async () => root.render(render(true)));
  expect(container.querySelector(".overview-menu")).toBeNull();
  await act(async () => root.render(render(false)));
  await act(async () => root.render(render(true)));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  expect(onOpen).toHaveBeenCalledTimes(2);

  await act(async () => root.render(render(false, "second")));
  expect(container.querySelector(".overview-menu")).toBeNull();
  await act(async () => root.render(render(true, "third")));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
  expect(onOpen).toHaveBeenCalledTimes(3);
  await act(async () => root.render(render(false, "third")));
  expect(container.querySelector(".overview-menu")).not.toBeNull();
});

it("preserves outside focus on automatic Escape dismissal and restores the trigger after keyboard navigation", async () => {
  await act(async () =>
    root.render(
      <>
        <input />
        <BrowserTopbar
          open={false}
          onToggle={() => {}}
          onToggleChanges={() => {}}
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
  await act(async () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    ),
  );
  expect(container.querySelector(".overview-menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);

  const input = container.querySelector("input")!;
  input.focus();
  await act(async () =>
    root.render(
      <>
        <input />
        <BrowserTopbar
          open={false}
          onToggle={() => {}}
          onToggleChanges={() => {}}
          isRunning
        />
      </>,
    ),
  );
  await act(async () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    ),
  );
  expect(container.querySelector(".overview-menu")).toBeNull();
  expect(document.activeElement).toBe(input);
});
