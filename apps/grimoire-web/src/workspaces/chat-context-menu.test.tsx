// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/i18n";
import { ProjectChatList } from "./project-chat-list";
import { RenameChatDialog } from "./chat-context-menu";
import { CatalogStore } from "./catalog-store";
import type { Workspace, WorkspaceChat } from "./types";

const writeClipboardText = vi.hoisted(() => vi.fn());
vi.mock("../desktop/clipboard", () => ({ writeClipboardText }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  writeClipboardText.mockReset();
});

async function renderList(
  onRenameChat?: (chat: WorkspaceChat) => void,
  onDeleteChat: (chat: WorkspaceChat) => void = () => {},
) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <I18nProvider>
        <ProjectChatList
          workspace={
            { id: "ws-1", name: "Grimoire", path: "/repo" } as Workspace
          }
          chats={[
            {
              id: "session-alpha",
              title: "Alpha chat",
              workspaceId: "ws-1",
              updatedAt: "2026-12-28T06:00:00.000Z",
            },
            {
              id: "session-beta",
              title: "Beta chat",
              workspaceId: "ws-1",
              updatedAt: "2026-12-28T05:00:00.000Z",
            },
          ]}
          onOpenChat={() => {}}
          onRenameChat={onRenameChat}
          onDeleteChat={onDeleteChat}
        />
      </I18nProvider>,
    ),
  );
  return [...container.querySelectorAll<HTMLLIElement>(".project-thread-row")];
}

function rightClick(element: Element, x = 80, y = 120) {
  return act(async () => {
    element.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
      }),
    );
  });
}

describe("ChatContextMenu", () => {
  it("supports keyboard navigation across rename, copy session ID, and delete", async () => {
    const onRename = vi.fn();
    const onDelete = vi.fn();
    writeClipboardText.mockResolvedValue(undefined);
    const rows = await renderList(onRename, onDelete);
    await rightClick(rows[0]!);

    const items = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ];
    expect(items.map((item) => item.textContent)).toEqual([
      "重命名对话",
      "复制 Session ID",
      "删除聊天",
    ]);
    expect(document.activeElement).toBe(items[0]);

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(items[1]);

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(items[2]);

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(items[0]);

    await act(async () => items[0]!.click());
    expect(onRename).toHaveBeenCalledWith(
      expect.objectContaining({ id: "session-alpha", title: "Alpha chat" }),
    );
    expect(document.body.querySelector('[role="menu"]')).toBeNull();

    await rightClick(rows[1]!);
    const deleteItem = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ].at(-1)!;
    await act(async () => deleteItem.click());
    expect(onDelete).toHaveBeenCalledWith(
      expect.objectContaining({ id: "session-beta", title: "Beta chat" }),
    );
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
  });

  it("copies the exact session ID on right-click, closes the menu, and restores focus", async () => {
    writeClipboardText.mockResolvedValue(undefined);
    const rows = await renderList();
    await rightClick(rows[0]!);

    const menu = document.body.querySelector('[role="menu"]')!;
    expect(menu).not.toBeNull();
    const item = menu.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(item.textContent).toContain("复制 Session ID");
    expect(document.activeElement).toBe(item);

    await act(async () => item.click());
    expect(writeClipboardText).toHaveBeenCalledWith("session-alpha");
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(rows[0]!.querySelector("button"));
  });

  it("keeps the menu open with an alert when copying fails", async () => {
    writeClipboardText.mockRejectedValue(new Error("denied"));
    const rows = await renderList();
    await rightClick(rows[0]!);

    const item =
      document.body.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    await act(async () => item.click());
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("无法复制 Session ID");
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
  });

  it("moves to another row on right-click and closes on Escape or outside click", async () => {
    writeClipboardText.mockResolvedValue(undefined);
    const rows = await renderList();
    await rightClick(rows[0]!);
    await rightClick(rows[1]!);

    const menus = document.body.querySelectorAll('[role="menu"]');
    expect(menus).toHaveLength(1);
    expect(menus[0]!.getAttribute("aria-label")).toContain("Beta chat");

    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(rows[1]!.querySelector("button"));

    await rightClick(rows[0]!);
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
  });

  it("preserves keyboard focus across parent re-renders while open", async () => {
    const rows = await renderList(
      () => {},
      () => {},
    );
    await rightClick(rows[0]!);

    const items = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ];
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(items[2]);

    // Trigger a parent re-render (recreating inline handlers & catalog props).
    await act(async () =>
      root!.render(
        <I18nProvider>
          <ProjectChatList
            workspace={
              { id: "ws-1", name: "Grimoire", path: "/repo" } as Workspace
            }
            chats={[
              {
                id: "session-alpha",
                title: "Alpha chat",
                workspaceId: "ws-1",
                updatedAt: "2026-12-28T06:00:00.000Z",
              },
              {
                id: "session-beta",
                title: "Beta chat",
                workspaceId: "ws-1",
                updatedAt: "2026-12-28T05:00:00.000Z",
              },
            ]}
            onOpenChat={() => {}}
            onRenameChat={() => {}}
            onDeleteChat={() => {}}
          />
        </I18nProvider>,
      ),
    );
    expect(document.activeElement).toBe(items[2]);
  });

  it("closes when focus leaves the menu and does not intercept arrow keys outside it", async () => {
    const rows = await renderList(
      () => {},
      () => {},
    );
    const externalInput = document.createElement("input");
    container!.append(externalInput);
    await rightClick(rows[0]!);

    // Tabbing out closes the menu.
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      );
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();

    // Moving focus to an external input closes the menu and preserves input arrow keys.
    await rightClick(rows[0]!);
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      externalInput.focus();
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    const arrowEvent = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    externalInput.dispatchEvent(arrowEvent);
    expect(arrowEvent.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(externalInput);
  });

  it("ignores a stale copy completion after switching to another chat menu", async () => {
    let resolveFirst!: () => void;
    const firstCopy = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    writeClipboardText.mockReturnValueOnce(firstCopy);
    const rows = await renderList();

    await rightClick(rows[0]!);
    const firstItem =
      document.body.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    await act(async () => firstItem.click());

    // Open menu for the second row before the first copy resolves.
    await rightClick(rows[1]!);
    const secondMenu = document.body.querySelector('[role="menu"]');
    expect(secondMenu?.getAttribute("aria-label")).toContain("Beta chat");

    await act(async () => {
      resolveFirst();
      await firstCopy;
    });
    expect(document.body.querySelector('[role="menu"]')).toBe(secondMenu);
    expect(document.activeElement).toBe(
      secondMenu!.querySelector('[role="menuitem"]'),
    );
  });
});

describe("RenameChatDialog", () => {
  it("submits trimmed title, disables blank submit, and shows error feedback", async () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const target: WorkspaceChat = {
      id: "session-alpha",
      title: "Alpha chat",
      workspaceId: "ws-1",
    };

    const renderDialog = (props: {
      chat?: WorkspaceChat;
      pending?: boolean;
      error?: string;
    }) =>
      act(async () =>
        root!.render(
          <I18nProvider>
            <RenameChatDialog
              chat={props.chat}
              pending={Boolean(props.pending)}
              error={props.error ?? ""}
              onCancel={onCancel}
              onConfirm={onConfirm}
            />
          </I18nProvider>,
        ),
      );

    await renderDialog({ chat: target });
    const input = container.querySelector<HTMLInputElement>("input")!;
    const submit = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    const form = container.querySelector("form")!;
    expect(input.value).toBe("Alpha chat");

    const setValue = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });

    await setValue("   ");
    expect(submit.disabled).toBe(true);

    await setValue("  Renamed chat  ");
    expect(submit.disabled).toBe(false);
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(onConfirm).toHaveBeenCalledWith("Renamed chat");

    await renderDialog({ chat: target, error: "无法重命名对话，请重试。" });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "无法重命名对话，请重试。",
    );
  });
});

describe("CatalogStore.renameThread", () => {
  it("updates only the matching thread title and notifies subscribers", () => {
    const store = new CatalogStore();
    const listener = vi.fn();
    store.setState({
      version: 1,
      workspaceIds: ["ws-1"],
      threads: [
        {
          id: "t1",
          workspaceId: "ws-1",
          title: "Old",
          status: "idle",
          archived: false,
          createdAt: "2026-12-28T00:00:00.000Z",
          updatedAt: "2026-12-28T00:00:00.000Z",
          messageCount: 1,
          sessionFile: "/sessions/t1.jsonl",
        },
        {
          id: "t2",
          workspaceId: "ws-1",
          title: "Other",
          status: "idle",
          archived: false,
          createdAt: "2026-12-28T00:00:00.000Z",
          updatedAt: "2026-12-28T00:00:00.000Z",
          messageCount: 1,
          sessionFile: "/sessions/t2.jsonl",
        },
      ],
    });
    store.view().subscribe(listener);
    store.renameThread("ws-1", "t1", "New");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.view().getTitle("ws-1", "t1")).toBe("New");
    expect(store.view().getTitle("ws-1", "t2")).toBe("Other");
  });
});
