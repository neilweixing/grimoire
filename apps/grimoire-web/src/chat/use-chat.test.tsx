// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { usePiRuntime } from "@assistant-ui/react-pi";
import { I18nProvider } from "../i18n/i18n";
import { useGrimoireChat } from "./use-chat";

vi.mock("@assistant-ui/react-pi", async (original) => ({
  ...(await original<typeof import("@assistant-ui/react-pi")>()),
  usePiRuntime: vi.fn(),
}));

it("reloads authoritative titles without sending a second rename request", async () => {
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
  const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) =>
    String(input).endsWith("/title")
      ? new Response(JSON.stringify({ title: "Generated title" }), {
          headers: { "Content-Type": "application/json" },
        })
      : new Response(null, { status: 204 }),
  );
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
    expect(chat!.isRunning).toBe(false);
    await act(async () => {
      running = true;
      notify();
    });
    expect(chat!.isRunning).toBe(true);
    await act(async () => {
      running = false;
      notify();
    });
    expect(chat!.isRunning).toBe(false);
    await act(async () =>
      chat!.client.sendMessage("thread", { content: "A task" }),
    );
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(rename).not.toHaveBeenCalled();
    expect(
      fetch.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
      ),
    ).toBe(false);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    container.remove();
  }
});
