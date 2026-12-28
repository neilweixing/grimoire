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
      expect(chat!.notice?.message ?? "").toBe(
        selectionError && scenario !== "switched" ? message : "",
      );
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

it("applies draft model and thinking level when initializing a thread early", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const calls: string[] = [];
  let chat: ReturnType<typeof useGrimoireChat> | undefined;
  const state = {
    mainThreadId: "__new__",
    threadIds: [],
    threadItems: {},
  };
  const runtime = {
    thread: {
      subscribe: () => () => {},
      getState: () => ({ isRunning: false }),
    },
    threads: {
      subscribe: () => () => {},
      getState: () => state,
      mainItem: {
        initialize: async () => {
          const snapshot = await chat!.client.createThread({});
          calls.push(`initialized:${snapshot.metadata.config?.thinkingLevel}`);
          return { remoteId: snapshot.metadata.id };
        },
      },
    },
  } as unknown as ReturnType<typeof usePiRuntime>;
  vi.mocked(usePiRuntime).mockReturnValue(runtime);
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/pi/threads") && method === "POST") {
      calls.push("create");
      return Response.json(
        {
          metadata: {
            id: "created",
            status: "idle",
            config: {
              provider: "p1",
              modelId: "m1",
              thinkingLevel: "off",
            },
          },
          messages: [],
        },
        { status: 201 },
      );
    }
    if (url.endsWith("/pi/threads/created/model") && method === "POST") {
      calls.push(`model:${init?.body}`);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/pi/threads/created/thinking") && method === "POST") {
      calls.push(`thinking:${init?.body}`);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/pi/threads/created") && method === "GET") {
      calls.push("get");
      return Response.json({
        metadata: {
          id: "created",
          status: "idle",
          config: {
            provider: "p2",
            modelId: "m2",
            thinkingLevel: "high",
          },
        },
        messages: [],
      });
    }
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", fetch);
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
    await act(async () => {
      await chat!.ensureThread({
        model: { provider: "p2", modelId: "m2" },
        thinkingLevel: "high",
      });
    });
    expect(calls).toEqual([
      "create",
      'model:{"provider":"p2","modelId":"m2"}',
      'thinking:{"level":"high"}',
      "get",
      "initialized:high",
    ]);
    calls.length = 0;
    await act(async () => {
      await chat!.client.createThread({});
    });
    expect(calls).toEqual(["create"]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it("applies draft max thinking level when a concurrent initialize skips createThread", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const calls: string[] = [];
  const state = {
    mainThreadId: "__new__",
    threadIds: [],
    threadItems: {},
  };
  const runtime = {
    thread: {
      subscribe: () => () => {},
      getState: () => ({ isRunning: false }),
    },
    threads: {
      subscribe: () => () => {},
      getState: () => state,
      mainItem: {
        initialize: async () => ({ remoteId: "existing" }),
      },
    },
  } as unknown as ReturnType<typeof usePiRuntime>;
  vi.mocked(usePiRuntime).mockReturnValue(runtime);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(
        `${init?.method ?? "GET"} ${String(input)} ${init?.body ?? ""}`,
      );
      return new Response(null, { status: 204 });
    }),
  );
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
    await act(async () => {
      await chat!.ensureThread({
        model: { provider: "p2", modelId: "m2" },
        thinkingLevel: "max",
      });
    });
    expect(calls).toEqual([
      'POST /api/pi/threads/existing/model {"provider":"p2","modelId":"m2"}',
      'POST /api/pi/threads/existing/thinking {"level":"max"}',
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
