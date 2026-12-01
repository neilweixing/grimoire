// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CodexLogin } from "./codex-login";
import { api } from "../shared/api/api";
import type { ProviderLogin } from "@grimoire/core";

vi.mock("../shared/api/api", () => ({ api: vi.fn() }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let container: HTMLDivElement;
let authenticated: boolean;
let session: ProviderLogin;
const url = "https://auth.openai.com/oauth/authorize?state=fixture";
const onAuthenticated = vi.fn();
const onBusyChange = vi.fn();
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.trim() === label,
  )!;
beforeEach(() => {
  vi.useFakeTimers();
  authenticated = false;
  session = {
    id: "fixture-login",
    status: "pending",
    url,
    promptId: "fixture-prompt",
  };
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path === "/provider-auth") {
      if (init?.method === "DELETE") authenticated = false;
      return { authenticated };
    }
    if (path === "/provider-auth/login")
      return { id: session.id, status: "pending" };
    if (path.endsWith("/input")) {
      authenticated = true;
      session = { id: session.id, status: "complete" };
      return { ok: true };
    }
    if (init?.method === "DELETE") {
      session = { id: session.id, status: "cancelled" };
      return { ok: true };
    }
    return { ...session };
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  delete window.grimoireDesktop;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(api).mockReset();
  onAuthenticated.mockReset();
  onBusyChange.mockReset();
});
async function render() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <CodexLogin
        onAuthenticated={onAuthenticated}
        onBusyChange={onBusyChange}
      />,
    ),
  );
}
it("starts browser-only login, opens the desktop browser once, and keeps manual input behind a disclosure", async () => {
  const openAuthUrl = vi.fn(async () => {});
  window.grimoireDesktop = { app: { quit: vi.fn(), openAuthUrl } } as never;
  const openWeb = vi.spyOn(window, "open");
  await render();
  expect(container.querySelectorAll("button")).toHaveLength(1);
  await act(async () => button("使用 ChatGPT 登录").click());
  expect(api).toHaveBeenCalledWith(
    "/provider-auth/login",
    expect.objectContaining({ body: JSON.stringify({ method: "browser" }) }),
  );
  expect(openAuthUrl).toHaveBeenCalledWith(url);
  expect(openWeb).not.toHaveBeenCalled();
  expect(container.querySelector("input")).toBeNull();
  await act(async () => vi.advanceTimersByTime(1600));
  expect(openAuthUrl).toHaveBeenCalledOnce();
  await act(async () => button("手动填写授权码").click());
  const input = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "fixture-code");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(api).toHaveBeenCalledWith(
    "/provider-auth/login/fixture-login/input",
    expect.objectContaining({
      body: JSON.stringify({
        promptId: "fixture-prompt",
        value: "fixture-code",
      }),
    }),
  );
  await act(async () => vi.advanceTimersByTime(800));
  expect(onAuthenticated).toHaveBeenLastCalledWith(true);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  await act(async () => button("退出所有项目的登录").click());
  expect(onAuthenticated).toHaveBeenLastCalledWith(false);
});
it("reserves a web tab during the click and reuses it when Pi provides the URL", async () => {
  const popup = {
    opener: window,
    closed: false,
    location: { replace: vi.fn() },
    close: vi.fn(),
  };
  const open = vi
    .spyOn(window, "open")
    .mockReturnValue(popup as unknown as Window);
  await render();
  await act(async () => button("使用 ChatGPT 登录").click());
  expect(open).toHaveBeenCalledExactlyOnceWith("about:blank", "_blank");
  expect(popup.opener).toBeNull();
  expect(popup.location.replace).toHaveBeenCalledWith(url);
  expect(open.mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(api).mock.invocationCallOrder[1]!,
  );
  await act(async () => button("取消").click());
  expect(api).toHaveBeenCalledWith("/provider-auth/login/fixture-login", {
    method: "DELETE",
  });
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});
it("offers a user-triggered reopen when a popup is blocked", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  await render();
  await act(async () => button("使用 ChatGPT 登录").click());
  expect(open).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => button("重新打开浏览器").click());
  expect(open).toHaveBeenLastCalledWith(url, "_blank", "noopener,noreferrer");
});
it("closes an unused web tab and cancels login if the form closes during startup", async () => {
  const popup = { opener: window, closed: false, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  let complete!: (value: ProviderLogin) => void;
  const pending = new Promise<ProviderLogin>((resolve) => {
    complete = resolve;
  });
  const implementation = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, init) =>
    path === "/provider-auth/login" ? pending : implementation(path, init),
  );
  await render();
  await act(async () => button("使用 ChatGPT 登录").click());
  await act(async () => root!.unmount());
  root = undefined;
  expect(popup.close).toHaveBeenCalled();
  await act(async () => complete({ id: "late-login", status: "pending" }));
  expect(api).toHaveBeenCalledWith("/provider-auth/login/late-login", {
    method: "DELETE",
  });
});
