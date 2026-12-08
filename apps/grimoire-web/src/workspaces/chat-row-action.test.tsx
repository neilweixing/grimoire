// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/i18n";
import { ChatRowAction } from "./chat-row-action";
import {
  chatKey,
  clearWorkspaceChatTracking,
  reconcileCompletedChats,
} from "./chat-completion";

describe("ChatRowAction", () => {
  it("tracks running spinner, completed dot, and preserves the delete action in its shared slot", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    const root = createRoot(container);
    const onDelete = vi.fn();
    const render = (running: boolean, completed = false) =>
      act(async () =>
        root.render(
          <I18nProvider>
            <ChatRowAction
              running={running}
              completed={completed}
              title="A long task title"
              onDelete={onDelete}
            />
          </I18nProvider>,
        ),
      );
    try {
      await render(true, false);
      expect(container.querySelector('[role="status"]')).not.toBeNull();
      expect(container.querySelector(".chat-completed-dot")).toBeNull();
      const button = container.querySelector("button")!;
      expect(button.getAttribute("aria-label")).toContain("A long task title");
      await act(async () => button.click());
      expect(onDelete).toHaveBeenCalledOnce();

      // Running takes precedence even if completed is somehow true
      await render(true, true);
      expect(container.querySelector(".chat-completed-dot")).toBeNull();

      // Completed without running shows the dot indicator in the same slot
      await render(false, true);
      const dot = container.querySelector(".chat-completed-dot");
      expect(dot).not.toBeNull();
      expect(dot?.getAttribute("role")).toBe("status");
      expect(container.querySelector("button")).toBe(button);

      // Once cleared, no status indicator remains while delete stays mounted
      await render(false, false);
      expect(container.querySelector('[role="status"]')).toBeNull();
      expect(container.querySelector("button")).toBe(button);
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe("reconcileCompletedChats", () => {
  it("marks background chats completed when running transitions to idle and clears once opened", () => {
    // Initial cold load with idle chats produces no unread dots
    let state = reconcileCompletedChats({
      previousRunning: new Map(),
      previousCompleted: new Set(),
      chats: [
        { id: "c1", title: "One", workspaceId: "w1", running: false },
        { id: "c2", title: "Two", workspaceId: "w2", running: true },
      ],
      activeChatKey: chatKey("w1", "c1"),
      viewingChat: true,
    });
    expect(state.nextCompleted.size).toBe(0);

    // Background chat w2:c2 finishes -> becomes completed dot
    state = reconcileCompletedChats({
      previousRunning: state.nextRunning,
      previousCompleted: state.nextCompleted,
      chats: [
        { id: "c1", title: "One", workspaceId: "w1", running: false },
        { id: "c2", title: "Two", workspaceId: "w2", running: false },
      ],
      activeChatKey: chatKey("w1", "c1"),
      viewingChat: true,
    });
    expect(state.changed).toBe(true);
    expect(state.nextCompleted.has(chatKey("w2", "c2"))).toBe(true);

    // Opening w2:c2 clears its dot immediately
    state = reconcileCompletedChats({
      previousRunning: state.nextRunning,
      previousCompleted: state.nextCompleted,
      chats: [
        { id: "c1", title: "One", workspaceId: "w1", running: false },
        { id: "c2", title: "Two", workspaceId: "w2", running: false },
      ],
      activeChatKey: chatKey("w2", "c2"),
      viewingChat: true,
    });
    expect(state.changed).toBe(true);
    expect(state.nextCompleted.size).toBe(0);
  });

  it("does not show a dot for a chat that finishes while being actively viewed, but marks it when hidden behind Plugins", () => {
    let state = reconcileCompletedChats({
      previousRunning: new Map([[chatKey("w1", "c1"), true]]),
      previousCompleted: new Set(),
      chats: [{ id: "c1", title: "One", workspaceId: "w1", running: false }],
      activeChatKey: chatKey("w1", "c1"),
      viewingChat: true,
    });
    expect(state.nextCompleted.size).toBe(0);

    // Running chat finishes while user is viewing Plugins
    state = reconcileCompletedChats({
      previousRunning: new Map([[chatKey("w1", "c1"), true]]),
      previousCompleted: new Set(),
      chats: [{ id: "c1", title: "One", workspaceId: "w1", running: false }],
      activeChatKey: chatKey("w1", "c1"),
      viewingChat: false,
    });
    expect(state.nextCompleted.has(chatKey("w1", "c1"))).toBe(true);

    // Returning from Plugins clears it
    state = reconcileCompletedChats({
      previousRunning: state.nextRunning,
      previousCompleted: state.nextCompleted,
      chats: [{ id: "c1", title: "One", workspaceId: "w1", running: false }],
      activeChatKey: chatKey("w1", "c1"),
      viewingChat: true,
    });
    expect(state.nextCompleted.size).toBe(0);
  });

  it("clears completed dots when a chat starts running again, ignores unknown running states, and cleans up deleted workspaces", () => {
    const running = new Map([[chatKey("w1", "c1"), true]]);
    const completed = new Set([chatKey("w2", "c2")]);

    // Undefined running status does not falsely trigger completion
    const skipped = reconcileCompletedChats({
      previousRunning: running,
      previousCompleted: completed,
      chats: [{ id: "c1", title: "One", workspaceId: "w1" }],
      activeChatKey: chatKey("w2", "c3"),
      viewingChat: true,
    });
    expect(skipped.nextCompleted.has(chatKey("w1", "c1"))).toBe(false);
    expect(skipped.nextRunning.get(chatKey("w1", "c1"))).toBe(true);

    // Starting a new run on w2:c2 clears its dot
    const restarted = reconcileCompletedChats({
      previousRunning: skipped.nextRunning,
      previousCompleted: skipped.nextCompleted,
      chats: [{ id: "c2", title: "Two", workspaceId: "w2", running: true }],
      activeChatKey: chatKey("w1", "c1"),
      viewingChat: true,
    });
    expect(restarted.nextCompleted.has(chatKey("w2", "c2"))).toBe(false);

    // Deleting a workspace purges all tracked entries for that workspace
    const purged = clearWorkspaceChatTracking(
      new Map([
        [chatKey("w1", "c1"), true],
        [chatKey("w2", "c2"), false],
      ]),
      new Set([chatKey("w1", "c1"), chatKey("w2", "c2")]),
      "w1",
    );
    expect(purged.changed).toBe(true);
    expect(purged.nextCompleted.has(chatKey("w1", "c1"))).toBe(false);
    expect(purged.nextCompleted.has(chatKey("w2", "c2"))).toBe(true);
  });
});
