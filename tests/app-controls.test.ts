import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
const require = createRequire(import.meta.url);
const {
  attachAppBridge,
  minimizeOnClose,
} = require("../apps/grimoire-desktop/src/bridges/app-controls.cjs");
function fixture() {
  const window = Object.assign(new EventEmitter(), {
    minimize: vi.fn(),
    webContents: { mainFrame: { url: "http://127.0.0.1:12345/" } },
  });
  let quitting = false;
  const app = {
    quit: vi.fn(() => {
      quitting = true;
      window.emit("close", { preventDefault });
    }),
  };
  const preventDefault = vi.fn();
  const handlers = new Map<string, (event: any) => void>();
  const ipc = { handle: vi.fn((name, handler) => handlers.set(name, handler)) };
  minimizeOnClose(window, () => quitting);
  const clearCache = vi.fn(async () => {});
  const openExternal = vi.fn(async (_url: string) => {});
  attachAppBridge(
    ipc,
    app,
    () => window,
    () => "http://127.0.0.1:12345",
    { clearCache, openExternal },
  );
  return {
    window,
    app,
    preventDefault,
    quit: handlers.get("grimoire:app-quit")!,
    cleanup: handlers.get("grimoire:app-clear-cache")!,
    clearCache,
    openExternal,
    openWeb: handlers.get("grimoire:open-web-url")! as (
      event: unknown,
      url: unknown,
    ) => Promise<void>,
    openAuth: handlers.get("grimoire:auth-open-url")! as (
      event: any,
      url: unknown,
    ) => Promise<void>,
    event: {
      sender: window.webContents,
      senderFrame: window.webContents.mainFrame,
    },
  };
}
it("keeps window close as minimize, while explicit Quit enters the normal application shutdown path", () => {
  const { window, app, preventDefault, quit, event } = fixture();
  window.emit("close", { preventDefault });
  expect(window.minimize).toHaveBeenCalledOnce();
  expect(preventDefault).toHaveBeenCalledOnce();
  preventDefault.mockClear();
  quit(event);
  expect(app.quit).toHaveBeenCalledOnce();
  expect(window.minimize).toHaveBeenCalledOnce();
  expect(preventDefault).not.toHaveBeenCalled();
});
it("does not allow embedded pages, child frames or foreign origins to quit the app", () => {
  const { app, quit, event } = fixture();
  expect(() => quit({ ...event, sender: {} })).toThrow("main application");
  expect(() =>
    quit({ ...event, senderFrame: { url: event.senderFrame.url } }),
  ).toThrow("main application");
  event.senderFrame.url = "https://untrusted.example/";
  expect(() => quit(event)).toThrow("main application");
  expect(app.quit).not.toHaveBeenCalled();
});
it("rejects stale quit requests after the main window is gone", () => {
  const app = { quit: vi.fn() };
  let quit!: (event: unknown) => void;
  attachAppBridge(
    {
      handle: (_: string, handler: typeof quit) => {
        quit = handler;
      },
    },
    app,
    () => undefined,
    () => "http://127.0.0.1:12345",
  );
  expect(() => quit({})).toThrow("main application");
  expect(app.quit).not.toHaveBeenCalled();
});

it("permits cache cleanup only from the main app frame and propagates failures", async () => {
  const { cleanup, clearCache, event } = fixture();
  await expect(cleanup({ ...event, sender: {} })).rejects.toThrow(
    "main application",
  );
  await expect(
    cleanup({ ...event, senderFrame: { url: event.senderFrame.url } }),
  ).rejects.toThrow("main application");
  expect(clearCache).not.toHaveBeenCalled();
  await cleanup(event);
  expect(clearCache).toHaveBeenCalledOnce();
  clearCache.mockRejectedValueOnce(new Error("busy"));
  await expect(cleanup(event)).rejects.toThrow("busy");
  event.senderFrame.url = "https://foreign.example/";
  await expect(cleanup(event)).rejects.toThrow("main application");
  expect(clearCache).toHaveBeenCalledTimes(2);
});

it("opens only OpenAI login URLs from the main app frame in the system browser", async () => {
  const { openAuth, openExternal, event } = fixture();
  const allowed = "https://auth.openai.com/oauth/authorize?state=fixture";
  await openAuth(event, allowed);
  expect(openExternal).toHaveBeenCalledWith(allowed);
  await openAuth(event, "https://auth.openai.com/codex/device");
  for (const url of [
    "file:///tmp/file",
    "javascript:alert(1)",
    "http://auth.openai.com/oauth/authorize",
    "https://evil.example/oauth/authorize",
    "https://auth.openai.com@evil.example/oauth/authorize",
    "https://auth.openai.com/other",
    "https://user@auth.openai.com/oauth/authorize",
  ]) {
    await expect(openAuth(event, url)).rejects.toThrow("Invalid login URL");
  }
  await expect(openAuth({ ...event, sender: {} }, allowed)).rejects.toThrow(
    "main application",
  );
  await expect(
    openAuth(
      { ...event, senderFrame: { url: event.senderFrame.url } },
      allowed,
    ),
  ).rejects.toThrow("main application");
  expect(openExternal).toHaveBeenCalledTimes(2);
});

it("opens web links only from the trusted application frame", async () => {
  const { openWeb, openExternal, event } = fixture();
  for (const url of [
    "https://example.org/docs?a=1#top",
    "http://localhost:5173/",
  ]) {
    await openWeb(event, url);
    expect(openExternal).toHaveBeenCalledWith(url);
  }
  for (const url of [
    "file:///tmp/x",
    "javascript:alert(1)",
    "data:text/html,test",
    "custom:open",
    "https://user:pass@example.org/",
    "/local",
    null,
  ]) {
    await expect(openWeb(event, url)).rejects.toThrow();
  }
  for (const sender of [
    { ...event, sender: {} },
    { ...event, senderFrame: { url: event.senderFrame.url } },
  ]) {
    await expect(openWeb(sender, "https://example.org")).rejects.toThrow(
      "main application",
    );
  }
  expect(openExternal).toHaveBeenCalledTimes(2);
});
