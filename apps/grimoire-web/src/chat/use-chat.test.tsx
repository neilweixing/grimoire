// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { usePiRuntime } from "@assistant-ui/react-pi";
import { SkillReferenceError } from "@grimoire/core";
import { I18nProvider } from "../i18n/i18n";
import { useGrimoireChat } from "./use-chat";

vi.mock("@assistant-ui/react-pi", async (original) => ({
  ...(await original<typeof import("@assistant-ui/react-pi")>()),
  usePiRuntime: vi.fn(),
}));

it.each(["selection", "other", "switched", "deleted"])(
  "restores rejected Skill drafts safely (%s)",
  async (scenario) => {
    const selectionError = scenario !== "other";
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const state = {
      mainThreadId: "local",
      threadIds: ["local"],
      threadItems: { local: { remoteId: "thread" } },
    };
    const setText = vi.fn();
    const getById = vi.fn(() => ({
      composer: { getState: () => ({ text: "New draft" }), setText },
    }));
    vi.mocked(usePiRuntime).mockReturnValue({
      thread: {
        subscribe: () => () => {},
        getState: () => ({ isRunning: false }),
      },
      threads: { subscribe: () => () => {}, getState: () => state, getById },
    } as unknown as ReturnType<typeof usePiRuntime>);
    const message = "所选 Skill 已不可用或指向已变化，请重新选择。";
    const fetch = vi.fn(async () => {
      if (scenario === "switched") state.mainThreadId = "another";
      if (scenario === "deleted") state.threadIds = [];
      return Response.json(
        {
          error: message,
          ...(selectionError && { code: "skill_selection_changed" }),
        },
        { status: 403 },
      );
    });
    vi.stubGlobal("fetch", fetch);
    let chat: ReturnType<typeof useGrimoireChat> | undefined;
    function Fixture() {
      chat = useGrimoireChat("fixture", "/fixture");
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(async () =>
        root.render(
          <I18nProvider>
            <Fixture />
          </I18nProvider>,
        ),
      );
      let failure: unknown;
      await act(async () => {
        try {
          await chat!.client.sendMessage("thread", {
            content: "[$fixture](/missing/SKILL.md) Keep this task",
          });
        } catch (error) {
          failure = error;
        }
      });
      expect(failure).toBeInstanceOf(Error);
      expect(failure instanceof SkillReferenceError).toBe(selectionError);
      expect(chat!.storageError).toBe(selectionError ? message : "");
      expect(fetch).toHaveBeenCalledOnce();
      expect(chat!.activityRevision).toBe(0);
      if (selectionError && scenario !== "deleted") {
        expect(getById).toHaveBeenCalledWith("local");
        expect(setText).toHaveBeenCalledWith(
          "[$fixture](/missing/SKILL.md) Keep this task\n\nNew draft",
        );
      } else expect(setText).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  },
);

it("sends without waiting for the title and reloads authoritative titles without renaming", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const rename = vi.fn();
  const reload = vi.fn(async () => {});
  const state = {
    mainThreadId: "thread",
    threadIds: ["thread"],
    threadItems: { thread: { remoteId: "thread", title: "New chat" } },
  };
  let running = false;
  let notify = () => {};
  const runtime = {
    thread: {
      subscribe: (listener: () => void) => {
        notify = listener;
        return () => {};
      },
      getState: () => ({ isRunning: running }),
    },
    threads: {
      subscribe: () => () => {},
      getState: () => state,
      reload,
      getItemById: () => ({ rename }),
    },
  } as unknown as ReturnType<typeof usePiRuntime>;
  vi.mocked(usePiRuntime).mockReturnValue(runtime);
  let releaseTitle = () => {};
  const titleGate = new Promise<void>((resolve) => {
    releaseTitle = resolve;
  });
  const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    if (String(input).endsWith("/title")) {
      await titleGate;
      return new Response(JSON.stringify({ title: "Generated title" }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  let chat: ReturnType<typeof useGrimoireChat> | undefined;
  function Fixture() {
    chat = useGrimoireChat("fixture", "/fixture");
    return null;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <Fixture />
        </I18nProvider>,
      ),
    );
    fetch.mockResolvedValueOnce(
      Response.json({
        metadata: { id: "thread", status: "idle" },
        messages: [],
      }),
    );
    await act(async () => {
      await chat!.client.createThread({});
    });
    const created = chat!.conversations[0]?.createdAt;
    expect(created).toEqual(expect.any(String));
    expect(chat!.isRunning).toBe(false);
    await act(async () => {
      running = true;
      notify();
    });
    expect(chat!.isRunning).toBe(true);
    expect(chat!.conversations[0]?.createdAt).toBe(created);
    await act(async () => {
      running = false;
      notify();
    });
    expect(chat!.isRunning).toBe(false);
    await act(async () =>
      chat!.client.sendMessage("thread", { content: "A task" }),
    );
    expect(
      fetch.mock.calls.some(([input]) => String(input).endsWith("/title")),
    ).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(chat!.activityRevision).toBe(1);
    await act(async () => releaseTitle());
    // Title updates arrive through the catalog event stream; no full reload.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(reload).not.toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
    expect(
      fetch.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
      ),
    ).toBe(false);
  } finally {
    releaseTitle();
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    container.remove();
  }
});
