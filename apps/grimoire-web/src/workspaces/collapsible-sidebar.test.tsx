// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CollapsibleSidebar,
  type CollapsibleSidebarHandle,
} from "./collapsible-sidebar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const select = vi.fn();
function Fixture() {
  const [expanded, setExpanded] = useState(false);
  const navigation = useRef<CollapsibleSidebarHandle>(null);
  return (
    <>
      <input aria-label="Draft" />
      <CollapsibleSidebar
        ref={navigation}
        expanded={expanded}
        onExpandedChange={setExpanded}
      >
        <button
          className="collapse-sidebar"
          onClick={() => setExpanded(!expanded)}
        >
          Toggle pin
        </button>
        <div>Projects</div>
        <div>Recent chats</div>
        <button
          className="chat-select"
          onClick={() => {
            select();
            navigation.current?.dismissPreview();
          }}
        >
          Open task
        </button>
        <button className="settings-button">Settings</button>
      </CollapsibleSidebar>
    </>
  );
}
const sidebar = () => container.querySelector<HTMLElement>(".sidebar")!;
const edge = () => container.querySelector<HTMLButtonElement>(".sidebar-edge")!;
const pointer = (element: Element, type: string, x = 0, y = 100) =>
  act(async () => {
    element.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerType: "mouse",
        clientX: x,
        clientY: y,
      }),
    );
  });
const tick = (milliseconds: number) =>
  act(async () => {
    vi.advanceTimersByTime(milliseconds);
  });
const hover = async () => {
  await pointer(edge(), "pointerover");
  await tick(150);
};

beforeEach(async () => {
  vi.useFakeTimers();
  select.mockReset();
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Fixture />));
  vi.spyOn(edge(), "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 8, 800),
  );
  vi.spyOn(sidebar(), "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 264, 800),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
});

it("reveals the whole sidebar after the edge delay without stealing draft focus", async () => {
  const draft = container.querySelector("input")!;
  draft.focus();
  expect(sidebar().hidden).toBe(true);
  await pointer(edge(), "pointerover");
  await tick(149);
  expect(sidebar().hidden).toBe(true);
  await tick(1);
  expect(sidebar().hidden).toBe(false);
  expect(sidebar().textContent).toContain("Projects");
  expect(sidebar().textContent).toContain("Recent chats");
  expect(sidebar().querySelector(".settings-button")).not.toBeNull();
  expect(document.activeElement).toBe(draft);
});

it("cancels accidental edge hovers and delays dismissal until the pointer stays outside", async () => {
  await pointer(edge(), "pointerover");
  await tick(100);
  await pointer(edge(), "pointerout");
  await tick(500);
  expect(sidebar().hidden).toBe(true);
  await hover();
  await pointer(sidebar(), "pointerout");
  await tick(299);
  expect(sidebar().hidden).toBe(false);
  await pointer(sidebar(), "pointerover");
  await tick(300);
  expect(sidebar().hidden).toBe(false);
  await pointer(document.body, "pointermove", 500);
  await tick(300);
  expect(sidebar().hidden).toBe(true);
});

it("supports keyboard entry and Escape without reopening on restored edge focus", async () => {
  await hover();
  await act(async () => edge().focus());
  expect(sidebar().hidden).toBe(false);
  await act(async () =>
    sidebar().querySelector<HTMLButtonElement>("button")!.focus(),
  );
  await act(async () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    ),
  );
  expect(sidebar().hidden).toBe(true);
  expect(document.activeElement).toBe(edge());
  await pointer(edge(), "pointerover");
  await tick(400);
  expect(sidebar().hidden).toBe(true);
  await pointer(edge(), "pointerout");
  await act(async () =>
    edge().dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    ),
  );
  expect(sidebar().hidden).toBe(false);
  expect(document.activeElement).toBe(sidebar().querySelector("button"));
  await pointer(document.body, "pointermove", 500);
  await act(async () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    ),
  );
  await hover();
  expect(sidebar().hidden).toBe(false);
});

it("keeps project menus usable and dismisses after a navigation action", async () => {
  await hover();
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  document.body.append(menu);
  await pointer(sidebar(), "pointerout");
  await tick(400);
  expect(sidebar().hidden).toBe(false);
  menu.remove();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".chat-select")!.click(),
  );
  expect(select).toHaveBeenCalledOnce();
  expect(sidebar().hidden).toBe(true);
});

it("pins the sidebar through its existing expand control and fully hides it again", async () => {
  await hover();
  await act(async () =>
    sidebar().querySelector<HTMLButtonElement>("button")!.click(),
  );
  expect(edge()).toBeNull();
  expect(sidebar().getAttribute("popover")).toBeNull();
  expect(sidebar().hidden).toBe(false);
  await pointer(document.body, "pointermove", 500);
  await tick(500);
  expect(sidebar().hidden).toBe(false);
  await act(async () =>
    sidebar().querySelector<HTMLButtonElement>("button")!.click(),
  );
  expect(edge()).not.toBeNull();
  expect(sidebar().hidden).toBe(true);
});
