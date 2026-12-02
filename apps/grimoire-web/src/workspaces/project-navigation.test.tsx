// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { ProjectNavigation } from "./project-navigation";
import type { Workspace } from "./types";

let container: HTMLDivElement;
let root: Root;
const onExpand = vi.fn();
const onOpenChat = vi.fn();
const onNewChat = vi.fn();
const onDeleteChat = vi.fn();
const workspaces = [
  { id: "one", name: "First project", path: "/first" },
  { id: "two", name: "Second project", path: "/second" },
] as Workspace[];
const chats = workspaces.map((workspace) => ({
  id: "same-thread-id",
  title: `${workspace.name} task`,
  workspaceId: workspace.id,
  running: workspace.id === "one",
}));

// Happy DOM does not implement the browser's top-layer API.
beforeAll(() => {
  HTMLElement.prototype.showPopover = vi.fn();
  HTMLElement.prototype.hidePopover = vi.fn();
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
});

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <ProjectNavigation
        workspaces={workspaces}
        chats={chats}
        currentWorkspaceId="one"
        currentChatId="same-thread-id"
        onExpand={onExpand}
        onOpenChat={onOpenChat}
        onNewChat={onNewChat}
        onDeleteChat={onDeleteChat}
      />,
    );
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});
const trigger = () => container.querySelector<HTMLButtonElement>("button")!;
const panel = () => container.querySelector<HTMLDivElement>('[role="dialog"]');
const pointer = (
  element: Element,
  type: string,
  relatedTarget: Element | null = null,
) =>
  act(async () => {
    element.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerType: "mouse",
        relatedTarget,
      }),
    );
  });
const tick = (duration: number) =>
  act(async () => {
    vi.advanceTimersByTime(duration);
  });
const hover = async () => {
  await pointer(trigger(), "pointerover");
  await tick(200);
};

it.each([64, 72])(
  "places the panel outside a %ipx rail and preserves the pointer bridge",
  async (railWidth) => {
    container.className = "sidebar-rail";
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, railWidth, 800),
    );
    vi.spyOn(trigger(), "getBoundingClientRect").mockReturnValue(
      new DOMRect((railWidth - 40) / 2, 180, 40, 40),
    );
    await hover();
    const inset = Number.parseFloat(panel()!.style.paddingLeft);
    const panelLeft = Number.parseFloat(panel()!.style.left) + inset;
    expect(panelLeft).toBe(railWidth + 5);
    expect(Number.parseFloat(panel()!.style.width) - inset).toBe(280);
    await pointer(trigger(), "pointerout");
    await tick(100);
    await pointer(panel()!, "pointerover");
    await tick(400);
    expect(panel()).not.toBeNull();
  },
);

it("opens only after a hover delay without expanding the sidebar or stealing focus", async () => {
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  try {
    await pointer(trigger(), "pointerover");
    await tick(199);
    expect(panel()).toBeNull();
    await tick(1);
    expect(panel()).not.toBeNull();
    expect(panel()!.querySelector('[role="tab"]')).toBeNull();
    expect(onExpand).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    expect(
      panel()!.querySelector(".project-thread.selected")?.textContent,
    ).toBe("First project task");
  } finally {
    input.remove();
  }
});

it("cancels accidental hovers and preserves the existing Projects click action", async () => {
  await pointer(trigger(), "pointerover");
  await tick(100);
  await pointer(trigger(), "pointerout");
  await tick(400);
  expect(panel()).toBeNull();
  await act(async () => trigger().click());
  expect(onExpand).toHaveBeenCalledOnce();
});

it("stays open across the gap and closes after leaving the panel even with a focused project", async () => {
  await hover();
  await pointer(trigger(), "pointerout");
  await tick(100);
  await pointer(panel()!, "pointerover");
  await tick(400);
  expect(panel()).not.toBeNull();
  const project = panel()!.querySelector<HTMLButtonElement>("button")!;
  await act(async () => {
    project.focus();
    project.click();
  });
  await pointer(panel()!, "pointerout");
  await tick(299);
  expect(panel()).not.toBeNull();
  await tick(1);
  expect(panel()).toBeNull();
});

it("supports keyboard browsing, Escape focus restoration, and outside dismissal", async () => {
  await act(async () => {
    trigger().focus();
    trigger().dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(panel()!.querySelector("button"));
  await tick(400);
  expect(panel()).not.toBeNull();
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(trigger());
  await hover();
  await pointer(document.body, "pointerdown");
  expect(panel()).toBeNull();
});

it("stays open while moving between project controls and empty panel space", async () => {
  await hover();
  const popup = panel()!;
  const project = popup.querySelector<HTMLButtonElement>("button")!;
  const heading = popup.querySelector("h2")!;
  await pointer(popup, "pointerout", project);
  await pointer(project, "pointerover", popup);
  await tick(400);
  expect(panel()).toBe(popup);
  await act(async () => project.focus());
  await pointer(project, "pointerout", heading);
  await pointer(heading, "pointerover", project);
  await act(async () =>
    project.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
    ),
  );
  await tick(400);
  expect(panel()).toBe(popup);
});

it("cancels closing when the pointer returns before the delay and closes on the next exit", async () => {
  await hover();
  await pointer(trigger(), "pointerout", panel());
  await pointer(panel()!, "pointerover", trigger());
  await pointer(panel()!, "pointerout");
  await tick(200);
  await pointer(panel()!, "pointerover");
  await tick(400);
  expect(panel()).not.toBeNull();
  await pointer(panel()!, "pointerout");
  await tick(300);
  expect(panel()).toBeNull();
});

it("opens a chat in its owning project and dismisses the panel", async () => {
  await hover();
  const project = panel()!.querySelector<HTMLButtonElement>(
    'button[title="/second"]',
  )!;
  await act(async () => project.click());
  const chat = [
    ...panel()!.querySelectorAll<HTMLButtonElement>(".project-thread"),
  ].find((button) => button.textContent === "Second project task")!;
  await act(async () => chat.click());
  expect(onOpenChat).toHaveBeenCalledWith("two", "same-thread-id");
  expect(panel()).toBeNull();
});

it("routes new chats and deletion through the existing project actions", async () => {
  await hover();
  await act(async () =>
    panel()!
      .querySelector<HTMLButtonElement>(
        'button[aria-label$=": Second project"]',
      )!
      .click(),
  );
  expect(onNewChat).toHaveBeenCalledWith("two");
  expect(panel()).toBeNull();
  await hover();
  await act(async () =>
    panel()!.querySelector<HTMLButtonElement>(".chat-delete")!.click(),
  );
  expect(onDeleteChat).toHaveBeenCalledWith(chats[0]);
  expect(panel()).toBeNull();
});
