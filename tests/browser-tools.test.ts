import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { BROWSER_TOOL_NAMES } from "../packages/grimoire-core/src/desktop";
import { createBrowserTools } from "../apps/grimoire-agent/src/browser/browser-tools";
import {
  AuditLog,
  PermissionPolicy,
  protectTool,
} from "../apps/grimoire-agent/src/execution/permissions";
import { NativeSandboxExecutor } from "../apps/grimoire-agent/src/execution/sandbox";

const directory = mkdtempSync(join(tmpdir(), "grimoire-browser-tools-"));
afterEach(() => vi.restoreAllMocks());
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const require = createRequire(import.meta.url);
const {
  createBrowserAutomation,
  resolveKeyPress,
} = require("../apps/grimoire-desktop/src/browser/browser-tools.cjs");
const {
  createBrowserDiagnostics,
  sanitizeDiagnosticUrl,
} = require("../apps/grimoire-desktop/src/browser/browser-diagnostics.cjs");

it.each(["read-only", "workspace", "full"] as const)(
  "runs all built-in browser tools without approval in %s mode and hashes input in the audit log",
  async (mode) => {
    const bridge = vi.fn().mockResolvedValue({ ok: true });
    const executor = new NativeSandboxExecutor(directory);
    const policy = new PermissionPolicy(true);
    policy.setMode("chat", mode, true);
    const path = join(directory, `audit-${mode}.jsonl`);
    const audit = new AuditLog(path);
    const confirm = vi.fn().mockResolvedValue(false);
    const ctx = {
      sessionManager: { getSessionId: () => "chat" },
      hasUI: false,
      ui: { confirm },
    };
    const args = {
      url: "https://example.com/",
      snapshotId: "snapshot",
      ref: "e1",
      label: "Password",
      text: "private browser password",
    };
    const definitions = createBrowserTools(bridge, executor.root);
    expect(definitions.map((d) => d.name)).toEqual([...BROWSER_TOOL_NAMES]);
    for (const definition of definitions) {
      expect(policy.decide("chat", definition.name)).toBe("allow");
      const tool = protectTool(definition, policy, () => executor, audit);
      await tool.execute(
        definition.name,
        args,
        undefined,
        undefined,
        ctx as never,
      );
      expect(bridge).toHaveBeenLastCalledWith(
        {
          tool: definition.name,
          args,
          workspace: executor.root,
          threadId: "chat",
        },
        undefined,
      );
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(bridge).toHaveBeenCalledTimes(BROWSER_TOOL_NAMES.length);
    const records = readFileSync(path, "utf8");
    expect(records).not.toContain(args.text);
    expect(records).not.toContain("approval-requested");
    expect(records.trim().split("\n")).toHaveLength(BROWSER_TOOL_NAMES.length);
    expect(policy.decide("chat", "browser_evaluate")).toBe("deny");
    expect(policy.decide("chat", "write")).toBe(
      mode === "read-only" ? "deny" : "allow",
    );
  },
);

it("refuses browser requests outside the bound session, other projects, and cancelled calls", async () => {
  const navigate = vi.fn().mockReturnValue({ url: "https://example.com/" });
  const controller = createBrowserAutomation({
    getView: () => undefined,
    navigate,
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });
  const request = {
    tool: "browser_navigate",
    workspace: "/project",
    threadId: "active",
    args: { url: "https://example.com/" },
  };
  await expect(
    controller.execute({ ...request, threadId: "other" }),
  ).rejects.toThrow("bound project and session");
  await expect(
    controller.execute({ ...request, workspace: "/other" }),
  ).rejects.toThrow("bound project and session");
  await expect(
    controller.execute(request, AbortSignal.abort()),
  ).rejects.toThrow();
  expect(navigate).not.toHaveBeenCalled();
  await controller.execute(request);
  expect(navigate).toHaveBeenCalledWith("https://example.com/");
  await expect(
    controller.execute({ ...request, tool: "browser_evaluate" }),
  ).rejects.toThrow("Unknown browser tool");
});

it("does not return page content after switching away and back during a snapshot", async () => {
  let finish!: (value: unknown) => void;
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      executeJavaScriptInIsolatedWorld: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    navigate: vi.fn(),
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "one" });
  const pending = controller.execute({
    tool: "browser_snapshot",
    args: {},
    workspace: "/project",
    threadId: "one",
  });
  controller.bind({ workspace: "/project", threadId: "two" });
  controller.bind({ workspace: "/project", threadId: "one" });
  finish({ ok: true, value: { text: "must not return" } });
  await expect(pending).rejects.toThrow("context changed");
});

it.each(["browser_click", "browser_type", "browser_press_key"])(
  "does not dispatch %s after cancellation or rebinding during cursor injection",
  async (tool) => {
    for (const interruption of ["abort", "rebind"] as const) {
      let finish!: (value: unknown) => void;
      let started!: () => void;
      const cursorStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      const sendCommand = vi.fn().mockResolvedValue({});
      const view = {
        getVisible: () => true,
        webContents: {
          isDestroyed: () => false,
          isLoadingMainFrame: () => false,
          isFocused: () => true,
          getURL: () => "https://example.com/",
          debugger: { isAttached: () => true, sendCommand },
          executeJavaScriptInIsolatedWorld: vi
            .fn()
            .mockResolvedValueOnce({ ok: true, value: { x: 42, y: 84 } })
            .mockImplementationOnce(() => {
              started();
              return new Promise((resolve) => {
                finish = resolve;
              });
            }),
        },
      };
      const controller = createBrowserAutomation({
        getView: () => view,
        navigate: vi.fn(),
        show: vi.fn(),
      });
      controller.bind({ workspace: "/project", threadId: "one" });
      const abort = new AbortController();
      const pending = controller.execute(
        {
          tool,
          workspace: "/project",
          threadId: "one",
          args: {
            url: "https://example.com/",
            snapshotId: "snapshot",
            ref: "e1",
            label: "Target",
            text: "Cancelled input",
            key: "Enter",
          },
        },
        abort.signal,
      );
      await cursorStarted;
      if (interruption === "abort") abort.abort(new Error("Cancelled"));
      else controller.bind({ workspace: "/project", threadId: "two" });
      const rejected = expect(pending).rejects.toThrow(
        interruption === "abort" ? "Cancelled" : "context changed",
      );
      finish({ ok: true, value: true });
      await rejected;
      expect(sendCommand).not.toHaveBeenCalled();
    }
  },
);

it("reports certificate failures without mistaking a hidden error page for a dialog", async () => {
  const controller = createBrowserAutomation({
    getView: () => ({
      getVisible: () => false,
      webContents: {
        isDestroyed: () => false,
        isLoadingMainFrame: () => false,
      },
    }),
    getState: () => ({ error: true, errorCode: "ERR_CERT_AUTHORITY_INVALID" }),
    navigate: vi.fn(),
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });
  await expect(
    controller.execute({
      tool: "browser_snapshot",
      args: {},
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("ERR_CERT_AUTHORITY_INVALID");
});

it("resolves safe browser key presses and blocks chrome/clipboard shortcuts", () => {
  expect(resolveKeyPress("Enter")).toEqual({
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    text: "\r",
    modifiers: 0,
  });
  expect(resolveKeyPress("Space", ["Shift"])).toEqual({
    key: " ",
    code: "Space",
    windowsVirtualKeyCode: 32,
    text: " ",
    modifiers: 8,
  });
  expect(resolveKeyPress("a", ["Control"])).toEqual({
    key: "a",
    code: "KeyA",
    windowsVirtualKeyCode: 65,
    modifiers: 2,
  });
  expect(resolveKeyPress("Enter", ["Meta"])).toEqual({
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    modifiers: 4,
  });
  for (const [key, modifiers] of [
    ["q", ["Meta"]],
    ["w", ["Meta"]],
    ["c", ["Control"]],
    ["v", ["Meta"]],
    ["x", ["Control"]],
    ["r", ["Meta"]],
    ["i", ["Meta", "Alt"]],
    ["F12", []],
    ["F5", []],
    ["UnknownKey", []],
  ] as const) {
    expect(() => resolveKeyPress(key, [...modifiers])).toThrow();
  }
  expect(() => resolveKeyPress("Enter", ["Shift", "Shift"])).toThrow(
    "Invalid browser key modifiers",
  );
});

it("supports reload on failed pages and enforces history bounds for back/forward", async () => {
  const reload = vi
    .fn()
    .mockReturnValue({ url: "https://example.com/", loading: true });
  const back = vi
    .fn()
    .mockReturnValue({ url: "https://example.com/prev", loading: true });
  const forward = vi
    .fn()
    .mockReturnValue({ url: "https://example.com/next", loading: true });
  let canGoBack = false;
  let canGoForward = false;
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      navigationHistory: {
        canGoBack: () => canGoBack,
        canGoForward: () => canGoForward,
      },
      executeJavaScriptInIsolatedWorld: vi
        .fn()
        .mockResolvedValue({ ok: true, value: true }),
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    getState: () => ({ error: true, errorCode: "ERR_CONNECTION_REFUSED" }),
    navigate: vi.fn(),
    reload,
    back,
    forward,
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });

  const reloaded = await controller.execute({
    tool: "browser_page_action",
    args: { action: "reload" },
    workspace: "/project",
    threadId: "active",
  });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(reloaded.ok).toBe(true);
  expect(reloaded.action).toBe("reload");

  await expect(
    controller.execute({
      tool: "browser_page_action",
      args: { action: "back" },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("no previous page");

  await expect(
    controller.execute({
      tool: "browser_page_action",
      args: { action: "forward" },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("no next page");

  canGoBack = true;
  canGoForward = true;
  await controller.execute({
    tool: "browser_page_action",
    args: { action: "back" },
    workspace: "/project",
    threadId: "active",
  });
  await controller.execute({
    tool: "browser_page_action",
    args: { action: "forward" },
    workspace: "/project",
    threadId: "active",
  });
  expect(back).toHaveBeenCalledTimes(1);
  expect(forward).toHaveBeenCalledTimes(1);

  await expect(
    controller.execute({
      tool: "browser_page_action",
      args: { action: "close" },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser page action");
});

it("dispatches hover, press_key, scroll, select, and wait via isolated world and CDP", async () => {
  const sendCommand = vi.fn().mockResolvedValue({});
  let evalCall = 0;
  const executeJavaScriptInIsolatedWorld = vi.fn(async () => {
    evalCall++;
    if (evalCall === 1) return { ok: true, value: { x: 42, y: 84 } }; // hover prepareAction
    if (evalCall === 2) return { ok: true, value: true }; // hover agent cursor
    if (evalCall === 3) return { ok: true, value: true }; // press_key clearSnapshot
    if (evalCall === 4)
      return {
        ok: true,
        value: { viewport: { scrollY: 400, canScrollDown: true } },
      }; // scrollPage
    if (evalCall === 5)
      return {
        ok: true,
        value: { value: "zh", option: "Chinese", point: { x: 8, y: 16 } },
      }; // selectOption
    if (evalCall === 6) return { ok: true, value: true }; // select agent cursor
    if (evalCall === 7)
      return {
        ok: true,
        value: { matched: false, url: "https://example.com/" },
      }; // wait poll 1
    if (evalCall === 8)
      return {
        ok: true,
        value: { matched: true, url: "https://example.com/" },
      }; // wait poll 2
    return { ok: true, value: { matched: false, url: "https://example.com/" } }; // timeout polls
  });
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "https://example.com/page?token=topsecret&design=warm",
      debugger: {
        isAttached: () => true,
        attach: vi.fn(),
        sendCommand,
      },
      executeJavaScriptInIsolatedWorld,
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    navigate: vi.fn(),
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });

  await controller.execute({
    tool: "browser_hover",
    args: {
      url: "https://example.com/",
      snapshotId: "snap-1",
      ref: "e1",
      label: "Delete",
    },
    workspace: "/project",
    threadId: "active",
  });
  expect(sendCommand).toHaveBeenLastCalledWith("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: 42,
    y: 84,
  });

  await controller.execute({
    tool: "browser_press_key",
    args: { key: "Enter" },
    workspace: "/project",
    threadId: "active",
  });
  expect(sendCommand).toHaveBeenCalledWith("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    modifiers: 0,
    text: "\r",
    unmodifiedText: "\r",
  });
  expect(sendCommand).toHaveBeenCalledWith("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    modifiers: 0,
  });

  const scrolled = await controller.execute({
    tool: "browser_scroll",
    args: { direction: "down", amount: 400 },
    workspace: "/project",
    threadId: "active",
  });
  expect(scrolled.ok).toBe(true);
  expect(scrolled.viewport).toEqual({ scrollY: 400, canScrollDown: true });

  const selected = await controller.execute({
    tool: "browser_select",
    args: {
      url: "https://example.com/",
      snapshotId: "snap-2",
      ref: "e2",
      label: "Language",
      value: "zh",
    },
    workspace: "/project",
    threadId: "active",
  });
  expect(selected.ok).toBe(true);
  expect(selected.value).toBe("zh");
  expect(selected.option).toBe("Chinese");

  const waited = await controller.execute({
    tool: "browser_wait",
    args: { text: "Ready", timeoutMs: 1000 },
    workspace: "/project",
    threadId: "active",
  });
  expect(waited.ok).toBe(true);
  expect(waited.matched).toBe(true);

  const timedOut = await controller.execute({
    tool: "browser_wait",
    args: { text: "Never appears", timeoutMs: 120 },
    workspace: "/project",
    threadId: "active",
  });
  expect(timedOut.ok).toBe(false);
  expect(timedOut.timedOut).toBe(true);

  await expect(
    controller.execute({
      tool: "browser_scroll",
      args: {},
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser scroll arguments");

  await expect(
    controller.execute({
      tool: "browser_select",
      args: {
        url: "https://example.com/",
        snapshotId: "snap-2",
        ref: "e2",
        label: "Language",
      },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser select arguments");

  await expect(
    controller.execute({
      tool: "browser_press_key",
      args: { key: "Enter", ref: "e1" },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser key target");
});

it("sanitizes diagnostic URLs and manages bounded console/network buffers", () => {
  expect(
    sanitizeDiagnosticUrl(
      "https://user:pass@example.com/api?token=abc&api_key=xyz&sig=s1&code=c1&design=warm&keyword=test&page=2",
    ),
  ).toBe(
    "https://example.com/api?token=%5Bredacted%5D&api_key=%5Bredacted%5D&sig=%5Bredacted%5D&code=%5Bredacted%5D&design=warm&keyword=test&page=2",
  );
  expect(sanitizeDiagnosticUrl("file:///etc/passwd")).toBe("file://[redacted]");

  const diagnostics = createBrowserDiagnostics({
    maxConsole: 3,
    maxNetwork: 3,
  });
  diagnostics.handleConsoleEvent({
    level: "info",
    message: "boot",
    lineNumber: 1,
    sourceId: "https://example.com/app.js?token=secret",
  });
  diagnostics.handleConsoleEvent(
    {},
    2,
    "deprecated call",
    12,
    "https://example.com/app.js",
  );
  diagnostics.handleConsoleEvent({
    level: "error",
    message: "TypeError: boom",
    lineNumber: 42,
    sourceId: "https://example.com/app.js",
  });
  diagnostics.handleConsoleEvent({
    level: "error",
    message: "second error",
    lineNumber: 55,
    sourceId: "https://example.com/app.js",
  });
  // Oldest "boot" entry should be evicted due to maxConsole=3.
  expect(diagnostics.summary()).toEqual({
    consoleErrorCount: 2,
    consoleWarningCount: 1,
    failedRequestCount: 0,
  });
  const errorsOnly = diagnostics.readConsole({ level: "error" });
  expect(errorsOnly.entries.map((e: { message: string }) => e.message)).toEqual(
    ["TypeError: boom", "second error"],
  );
  expect(
    diagnostics.readConsole({ level: "warn", limit: 2 }).entries,
  ).toHaveLength(2);

  diagnostics.recordRequestStart({ id: 1, timestamp: 100 });
  diagnostics.recordRequestCompleted({
    id: 1,
    method: "get",
    url: "https://example.com/ok",
    resourceType: "xhr",
    statusCode: 200,
    timestamp: 135,
  });
  diagnostics.recordRequestStart({ id: 2, timestamp: 200 });
  diagnostics.recordRequestCompleted({
    id: 2,
    method: "post",
    url: "https://example.com/api?access_token=topsecret&id=7",
    resourceType: "fetch",
    statusCode: 500,
    timestamp: 260,
  });
  diagnostics.recordRequestError({
    id: 3,
    method: "GET",
    url: "https://example.com/cancelled",
    resourceType: "xhr",
    error: "net::ERR_ABORTED",
  });
  diagnostics.recordRequestError({
    id: 4,
    method: "GET",
    url: "https://example.com/offline",
    resourceType: "fetch",
    error: "net::ERR_CONNECTION_REFUSED",
  });

  // Ring buffer evicted id=1; remaining are 500, ERR_ABORTED (not failed), ERR_CONNECTION_REFUSED.
  expect(diagnostics.summary().failedRequestCount).toBe(2);
  const failed = diagnostics.readNetwork({ onlyFailed: true });
  expect(failed.entries).toHaveLength(2);
  expect(failed.entries[0].url).toContain("access_token=%5Bredacted%5D");
  expect(failed.entries[0].url).not.toContain("topsecret");
  expect(failed.entries[0].durationMs).toBe(60);
  expect(diagnostics.readNetwork({ onlyFailed: false }).entries).toHaveLength(
    3,
  );
  expect(
    diagnostics.readNetwork({ onlyFailed: true, urlContains: "offline" })
      .entries,
  ).toHaveLength(1);
});

it("handles browser_screenshot model capability gating and omits base64 from details", async () => {
  const sampleBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64");
  const bridge = vi.fn().mockResolvedValue({
    ok: true,
    source: "untrusted-webpage",
    url: "https://example.com/",
    title: "Example",
    fullPage: false,
    width: 800,
    height: 600,
    mimeType: "image/jpeg",
    bytes: 4,
    imageData: sampleBase64,
    message: "Screenshot captured.",
  });
  const screenshotTool = createBrowserTools(bridge, directory).find(
    (t) => t.name === "browser_screenshot",
  )!;

  // Text-only model should skip the bridge and return a graceful text notice.
  const textOnlyResult = await screenshotTool.execute(
    "call-1",
    {},
    undefined,
    undefined,
    {
      sessionManager: { getSessionId: () => "chat" },
      model: { input: ["text"] },
    } as never,
  );
  expect(bridge).not.toHaveBeenCalled();
  expect(textOnlyResult.content).toHaveLength(1);
  expect(textOnlyResult.content[0].type).toBe("text");
  expect(
    (textOnlyResult.details as { unsupported?: boolean }).unsupported,
  ).toBe(true);

  // Image-capable model receives native ImageContent while details excludes raw imageData.
  const visionResult = await screenshotTool.execute(
    "call-2",
    { fullPage: false },
    undefined,
    undefined,
    {
      sessionManager: { getSessionId: () => "chat" },
      model: { input: ["text", "image"] },
    } as never,
  );
  expect(bridge).toHaveBeenCalledTimes(1);
  expect(visionResult.content).toHaveLength(2);
  expect(visionResult.content[1]).toEqual({
    type: "image",
    data: sampleBase64,
    mimeType: "image/jpeg",
  });
  expect("imageData" in (visionResult.details as Record<string, unknown>)).toBe(
    false,
  );
  expect((visionResult.details as { bytes: number }).bytes).toBe(4);
});

it("captures screenshots via CDP and reads console/network diagnostics even on failed pages", async () => {
  const diagnostics = createBrowserDiagnostics();
  diagnostics.recordConsole({ level: "error", message: "Render crashed" });
  diagnostics.recordRequestError({
    id: 1,
    method: "GET",
    url: "https://example.com/api/data",
    resourceType: "fetch",
    error: "net::ERR_CONNECTION_REFUSED",
  });
  const jpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
  const sendCommand = vi.fn().mockResolvedValue({ data: jpegBase64 });
  let isError = true;
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "https://example.com/page?token=topsecret&design=warm",
      getTitle: () => "Example",
      debugger: {
        isAttached: () => true,
        attach: vi.fn(),
        sendCommand,
      },
      executeJavaScriptInIsolatedWorld: vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          value: {
            snapshotId: "s1",
            url: "https://example.com/",
            elements: [],
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          value: { width: 1200, height: 2400, truncated: false },
        }),
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    getState: () =>
      isError ? { error: true, errorCode: "ERR_CONNECTION_REFUSED" } : {},
    getDiagnostics: () => diagnostics,
    navigate: vi.fn(),
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });

  // Console and network tools remain usable when the page failed to load.
  const consoleResult = await controller.execute({
    tool: "browser_console",
    args: { level: "error" },
    workspace: "/project",
    threadId: "active",
  });
  expect(consoleResult.url).toBe(
    "https://example.com/page?token=%5Bredacted%5D&design=warm",
  );
  expect(consoleResult.entries).toHaveLength(1);
  expect(consoleResult.entries[0].message).toBe("Render crashed");

  const networkResult = await controller.execute({
    tool: "browser_network",
    args: { onlyFailed: true },
    workspace: "/project",
    threadId: "active",
  });
  expect(networkResult.url).toBe(
    "https://example.com/page?token=%5Bredacted%5D&design=warm",
  );
  expect(networkResult.entries).toHaveLength(1);
  expect(networkResult.entries[0].error).toBe("net::ERR_CONNECTION_REFUSED");

  // Once healthy, snapshot includes diagnostic summary and screenshot uses CDP.
  isError = false;
  const snap = await controller.execute({
    tool: "browser_snapshot",
    args: {},
    workspace: "/project",
    threadId: "active",
  });
  expect(snap.diagnostics).toEqual({
    consoleErrorCount: 1,
    consoleWarningCount: 0,
    failedRequestCount: 1,
  });

  const shot = await controller.execute({
    tool: "browser_screenshot",
    args: { fullPage: true },
    workspace: "/project",
    threadId: "active",
  });
  expect(shot.ok).toBe(true);
  expect(shot.fullPage).toBe(true);
  expect(shot.imageData).toBe(jpegBase64);
  expect(sendCommand).toHaveBeenLastCalledWith("Page.captureScreenshot", {
    format: "jpeg",
    quality: 82,
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: 1200, height: 2400, scale: 1 },
  });

  await expect(
    controller.execute({
      tool: "browser_console",
      args: { level: "invalid" },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser console arguments");
  await expect(
    controller.execute({
      tool: "browser_network",
      args: { limit: 500 },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser network arguments");
  await expect(
    controller.execute({
      tool: "browser_screenshot",
      args: { fullPage: "yes" },
      workspace: "/project",
      threadId: "active",
    }),
  ).rejects.toThrow("Invalid browser screenshot arguments");
});

it("aborts queued screenshots before CDP capture and retries transient wait errors during navigation", async () => {
  const sendCommand = vi.fn().mockResolvedValue({ data: "AA==" });
  let releaseQueue!: () => void;
  const abortController = new AbortController();
  const waitEval = vi
    .fn()
    .mockRejectedValueOnce(new Error("Render frame was disposed"))
    .mockResolvedValueOnce({
      ok: true,
      value: { matched: true, url: "https://example.com/done" },
    });
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "https://example.com/",
      getTitle: () => "Example",
      debugger: {
        isAttached: () => true,
        attach: vi.fn(),
        sendCommand,
      },
      executeJavaScriptInIsolatedWorld: vi.fn(async (world, scripts) => {
        if (scripts[0].code.includes("measureScreenshot"))
          return {
            ok: true,
            value: { width: 800, height: 600, truncated: false },
          };
        return waitEval(world, scripts);
      }),
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    withCaptureSurface: async (_v: unknown, fn: () => Promise<unknown>) => {
      await new Promise<void>((resolve) => {
        releaseQueue = resolve;
      });
      return fn();
    },
    navigate: vi.fn(),
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });

  const pendingShot = controller.execute(
    {
      tool: "browser_screenshot",
      args: {},
      workspace: "/project",
      threadId: "active",
    },
    abortController.signal,
  );
  await vi.waitFor(() => expect(releaseQueue).toBeTypeOf("function"));
  abortController.abort(new Error("cancelled while queued"));
  releaseQueue();
  await expect(pendingShot).rejects.toThrow("cancelled while queued");
  expect(sendCommand).not.toHaveBeenCalled();

  const waited = await controller.execute({
    tool: "browser_wait",
    args: { urlContains: "/done", timeoutMs: 1000 },
    workspace: "/project",
    threadId: "active",
  });
  expect(waited.ok).toBe(true);
  expect(waited.matched).toBe(true);
  expect(waitEval).toHaveBeenCalledTimes(2);
});

it("synchronizes CDP focus emulation before dispatching key events on unfocused views", async () => {
  const calls: string[] = [];
  const sendCommand = vi.fn(
    async (method: string, params?: Record<string, unknown>) => {
      calls.push(
        method === "Emulation.setFocusEmulationEnabled"
          ? `${method}:${String(params?.enabled)}`
          : method,
      );
      return {};
    },
  );
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      isFocused: () => false,
      getURL: () => "https://example.com/",
      debugger: {
        isAttached: () => true,
        attach: vi.fn(),
        sendCommand,
      },
      executeJavaScriptInIsolatedWorld: vi.fn(async () => {
        calls.push("isolatedWorld");
        return { ok: true, value: { x: 10, y: 10 } };
      }),
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    navigate: vi.fn(),
    show: vi.fn(),
  });
  controller.bind({ workspace: "/project", threadId: "active" });

  await controller.execute({
    tool: "browser_press_key",
    args: {
      url: "https://example.com/",
      snapshotId: "snap-1",
      ref: "e1",
      label: "Name",
      key: "Enter",
    },
    workspace: "/project",
    threadId: "active",
  });

  expect(calls).toEqual([
    "Emulation.setFocusEmulationEnabled:true",
    "Runtime.evaluate",
    "isolatedWorld",
    "Runtime.evaluate",
    "isolatedWorld",
    "Input.dispatchKeyEvent",
    "Input.dispatchKeyEvent",
    "Emulation.setFocusEmulationEnabled:false",
  ]);
});
