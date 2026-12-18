// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BrowserTopbar } from "./browser-drawer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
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
