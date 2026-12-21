// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/i18n";
import { ProjectChatList } from "./project-chat-list";
import type { Workspace } from "./types";

it("shows the five most recently active chats, preserves selection, and expands each project independently", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const onOpenChat = vi.fn();
  const chats = Array.from({ length: 7 }, (_, index) => ({
    id: String(index),
    title: `Task ${index}`,
    workspaceId: "project",
    createdAt: new Date(index * 1000).toISOString(),
    updatedAt: new Date((7 - index) * 1000).toISOString(),
    running: index === 6,
  }));
  const render = (count = 7) =>
    act(async () =>
      root.render(
        <I18nProvider>
          {["project", "other"].map((id) => (
            <ProjectChatList
              key={id}
              workspace={{ id, name: id, path: `/${id}` } as Workspace}
              chats={chats
                .slice(0, count)
                .map((chat) => ({ ...chat, workspaceId: id }))}
              currentChatId={id === "project" ? "6" : undefined}
              onOpenChat={onOpenChat}
              onDeleteChat={() => {}}
            />
          ))}
        </I18nProvider>,
      ),
    );
  try {
    await render();
    const lists = container.querySelectorAll("ul");
    expect(lists[0]!.querySelectorAll(".project-thread")).toHaveLength(5);
    expect(lists[0]!.textContent).not.toContain("Task 6");
    expect(lists[0]!.querySelector(".project-thread")?.textContent).toBe(
      "Task 0",
    );
    const toggle = container.querySelector<HTMLButtonElement>(
      "button[aria-controls]",
    )!;
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(lists[0]!.querySelectorAll(".project-thread")).toHaveLength(7);
    expect(lists[1]!.querySelectorAll(".project-thread")).toHaveLength(5);
    expect(lists[0]!.querySelector(".selected")?.textContent).toBe("Task 6");
    await act(async () =>
      lists[0]!.querySelector<HTMLButtonElement>(".project-thread")!.click(),
    );
    expect(onOpenChat).toHaveBeenCalledWith("project", "0");
    expect(lists[0]!.querySelector(".project-thread")?.textContent).toBe(
      "Task 0",
    );
    chats[6]!.updatedAt = new Date(10_000).toISOString();
    await render();
    expect(lists[0]!.querySelector(".project-thread")?.textContent).toBe(
      "Task 6",
    );
    await act(async () => toggle.click());
    expect(lists[0]!.querySelectorAll(".project-thread")).toHaveLength(5);
    await render(5);
    expect(container.querySelector("button[aria-controls]")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
