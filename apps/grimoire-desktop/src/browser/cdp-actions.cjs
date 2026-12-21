const { randomUUID } = require("node:crypto");
const { sanitizeDiagnosticUrl } = require("./browser-diagnostics.cjs");
const { ALLOWED_TOOLS, resolveKeyPress } = require("./key-policy.cjs");
const {
  snapshotPage,
  prepareAction,
  agentCursorShow,
  selectOption,
  scrollPage,
  checkWaitCondition,
  clearSnapshot,
  measureScreenshot,
} = require("./page-scripts.cjs");

function hasCompleteTarget(args) {
  return (
    typeof args.url === "string" &&
    typeof args.snapshotId === "string" &&
    typeof args.ref === "string" &&
    typeof args.label === "string"
  );
}

function hasAnyTargetField(args) {
  return (
    args.url !== undefined ||
    args.snapshotId !== undefined ||
    args.ref !== undefined ||
    args.label !== undefined
  );
}

function createBrowserAutomation({
  getView,
  navigate,
  reload,
  back,
  forward,
  show,
  getState = () => ({}),
  getDiagnostics = () => undefined,
  withCaptureSurface = (_view, fn) => fn(),
}) {
  let binding;
  let context = randomUUID();
  const matches = (request) =>
    binding?.workspace === request.workspace &&
    binding?.threadId === request.threadId &&
    Boolean(request.threadId);
  const evaluate = async (contents, fn, payload) => {
    const code = `(()=>{try{return {ok:true,value:(${fn.toString()})(${JSON.stringify(payload)})};}catch(error){return {ok:false,error:error.message};}})()`;
    const result = await contents.executeJavaScriptInIsolatedWorld(
      1101,
      [{ code }],
      true,
    );
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const ensureStillActive = (request, requestContext, view, contents) => {
    if (
      getView() !== view ||
      contents.isDestroyed() ||
      !matches(request) ||
      context !== requestContext
    )
      throw new Error("The browser context changed.");
  };
  return {
    bind(next) {
      if (
        !next ||
        typeof next.workspace !== "string" ||
        (next.threadId !== null && typeof next.threadId !== "string")
      )
        throw new Error("Invalid browser chat binding.");
      if (
        next.workspace !== binding?.workspace ||
        next.threadId !== binding?.threadId
      )
        context = randomUUID();
      binding = next;
    },
    async execute(request, signal) {
      signal?.throwIfAborted();
      const requestContext = context;
      if (!matches(request))
        throw new Error(
          "Browser tools are restricted to their bound project and session.",
        );
      if (!ALLOWED_TOOLS.has(request.tool))
        throw new Error("Unknown browser tool.");
      const args =
        request.args && typeof request.args === "object" ? request.args : {};
      show();
      if (request.tool === "browser_navigate")
        return {
          ...navigate(args.url),
          message:
            "Navigation started. Read browser_snapshot before interacting.",
        };
      const view = getView();
      if (!view || view.webContents.isDestroyed())
        throw new Error("Open a webpage with browser_navigate first.");
      const contents = view.webContents;
      const checkPage = () => {
        const state = getState();
        if (state.error)
          throw new Error(
            `Browser page failed to load: ${state.errorCode || "unknown error"}. Browser certificate preferences can only be changed by the user in Settings.`,
          );
      };
      if (request.tool === "browser_page_action") {
        if (!["reload", "back", "forward"].includes(args.action))
          throw new Error("Invalid browser page action.");
        if (args.action === "back") {
          if (!contents.navigationHistory?.canGoBack())
            throw new Error(
              "Cannot go back: no previous page in browser history.",
            );
          await evaluate(contents, clearSnapshot, {}).catch(() => {});
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          const state = back
            ? back()
            : (contents.navigationHistory.goBack(), getState());
          return {
            ...state,
            ok: true,
            action: "back",
            message:
              "Navigated back. Read browser_snapshot before interacting.",
          };
        }
        if (args.action === "forward") {
          if (!contents.navigationHistory?.canGoForward())
            throw new Error(
              "Cannot go forward: no next page in browser history.",
            );
          await evaluate(contents, clearSnapshot, {}).catch(() => {});
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          const state = forward
            ? forward()
            : (contents.navigationHistory.goForward(), getState());
          return {
            ...state,
            ok: true,
            action: "forward",
            message:
              "Navigated forward. Read browser_snapshot before interacting.",
          };
        }
        await evaluate(contents, clearSnapshot, {}).catch(() => {});
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        const state = reload ? reload() : (contents.reload(), getState());
        return {
          ...state,
          ok: true,
          action: "reload",
          message: "Reload started. Read browser_snapshot before interacting.",
        };
      }
      if (request.tool === "browser_console") {
        const level = args.level ?? "all";
        const limit = args.limit ?? 50;
        const clear = args.clear ?? false;
        if (
          !["error", "warn", "all"].includes(level) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 200 ||
          typeof clear !== "boolean"
        )
          throw new Error("Invalid browser console arguments.");
        const diagnostics = getDiagnostics();
        const data = diagnostics
          ? diagnostics.readConsole({ level, limit, clear })
          : { total: 0, counts: { error: 0, warn: 0, total: 0 }, entries: [] };
        return {
          source: "untrusted-webpage",
          url: sanitizeDiagnosticUrl(contents.getURL()),
          ...data,
        };
      }
      if (request.tool === "browser_network") {
        const onlyFailed = args.onlyFailed ?? true;
        const urlContains = args.urlContains;
        const limit = args.limit ?? 50;
        const clear = args.clear ?? false;
        if (
          typeof onlyFailed !== "boolean" ||
          (urlContains !== undefined &&
            (typeof urlContains !== "string" ||
              !urlContains.length ||
              urlContains.length > 200)) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 200 ||
          typeof clear !== "boolean"
        )
          throw new Error("Invalid browser network arguments.");
        const diagnostics = getDiagnostics();
        const data = diagnostics
          ? diagnostics.readNetwork({ onlyFailed, urlContains, limit, clear })
          : { total: 0, failedCount: 0, entries: [] };
        return {
          source: "untrusted-webpage",
          url: sanitizeDiagnosticUrl(contents.getURL()),
          ...data,
        };
      }
      const deadline = Date.now() + 10_000;
      checkPage();
      if (!view.getVisible()) {
        if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
        const { width, height } = view.getBounds();
        await contents.debugger.sendCommand(
          "Emulation.setDeviceMetricsOverride",
          {
            width: Math.max(320, width),
            height: Math.max(240, height),
            deviceScaleFactor: 0,
            mobile: false,
          },
        );
      }
      while (contents.isLoadingMainFrame() && Date.now() < deadline) {
        checkPage();
        signal?.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 50));
        ensureStillActive(request, requestContext, view, contents);
      }
      signal?.throwIfAborted();
      checkPage();
      if (contents.isLoadingMainFrame())
        return {
          loading: true,
          url: contents.getURL(),
          message: "The page is still loading. Read another snapshot shortly.",
        };
      if (request.tool === "browser_snapshot") {
        const result = await evaluate(contents, snapshotPage, {
          id: randomUUID(),
          context: requestContext,
        });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        const diagnostics = getDiagnostics();
        return diagnostics
          ? { ...result, diagnostics: diagnostics.summary() }
          : result;
      }
      if (request.tool === "browser_screenshot") {
        const fullPage = args.fullPage ?? false;
        if (typeof fullPage !== "boolean")
          throw new Error("Invalid browser screenshot arguments.");
        const dims = await evaluate(contents, measureScreenshot, { fullPage });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
        const capture = async (quality) => {
          const params = {
            format: "jpeg",
            quality,
            fromSurface: true,
            ...(fullPage
              ? {
                  captureBeyondViewport: true,
                  clip: {
                    x: 0,
                    y: 0,
                    width: dims.width,
                    height: dims.height,
                    scale: 1,
                  },
                }
              : dims.truncated
                ? {
                    clip: {
                      x: 0,
                      y: 0,
                      width: dims.width,
                      height: dims.height,
                      scale: 1,
                    },
                  }
                : {}),
          };
          const response = await new Promise((resolve, reject) => {
            const timer = setTimeout(
              () => reject(new Error("Browser screenshot timed out.")),
              10_000,
            );
            const onAbort = () => {
              clearTimeout(timer);
              reject(signal.reason || new Error("Browser screenshot aborted."));
            };
            signal?.addEventListener("abort", onAbort, { once: true });
            if (signal?.aborted) return onAbort();
            contents.debugger
              .sendCommand("Page.captureScreenshot", params)
              .then((res) => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                resolve(res);
              })
              .catch((err) => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                reject(err);
              });
          });
          if (!response || typeof response.data !== "string" || !response.data)
            throw new Error("Failed to capture browser screenshot.");
          return response.data;
        };
        const { imageData, bytes } = await withCaptureSurface(
          view,
          async () => {
            signal?.throwIfAborted();
            ensureStillActive(request, requestContext, view, contents);
            let data = await capture(82);
            let size = Buffer.from(data, "base64").length;
            if (size > 2 * 1024 * 1024) {
              signal?.throwIfAborted();
              ensureStillActive(request, requestContext, view, contents);
              data = await capture(60);
              size = Buffer.from(data, "base64").length;
            }
            if (size > 3 * 1024 * 1024)
              throw new Error("Browser screenshot exceeded the size limit.");
            return { imageData: data, bytes: size };
          },
        );
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        return {
          ok: true,
          source: "untrusted-webpage",
          url: contents.getURL(),
          title:
            typeof contents.getTitle === "function" ? contents.getTitle() : "",
          fullPage,
          width: dims.width,
          height: dims.height,
          ...(dims.truncated ? { truncated: true } : {}),
          mimeType: "image/jpeg",
          bytes,
          imageData,
          message: "Screenshot captured.",
        };
      }
      if (request.tool === "browser_wait") {
        const text = args.text;
        const textGone = args.textGone;
        const urlContains = args.urlContains;
        const timeoutMs = args.timeoutMs ?? 5000;
        if (
          (text !== undefined &&
            (typeof text !== "string" || !text.length || text.length > 200)) ||
          (textGone !== undefined &&
            (typeof textGone !== "string" ||
              !textGone.length ||
              textGone.length > 200)) ||
          (urlContains !== undefined &&
            (typeof urlContains !== "string" ||
              !urlContains.length ||
              urlContains.length > 500)) ||
          !Number.isInteger(timeoutMs) ||
          timeoutMs < 100 ||
          timeoutMs > 10000
        )
          throw new Error("Invalid browser wait arguments.");
        const hasCondition = Boolean(text || textGone || urlContains);
        const maxWait = hasCondition ? timeoutMs : Math.min(timeoutMs, 5000);
        const started = Date.now();
        const waitDeadline = started + maxWait;
        if (!hasCondition) {
          while (Date.now() < waitDeadline) {
            signal?.throwIfAborted();
            checkPage();
            ensureStillActive(request, requestContext, view, contents);
            const remaining = waitDeadline - Date.now();
            if (remaining <= 0) break;
            await new Promise((resolve) =>
              setTimeout(resolve, Math.min(100, remaining)),
            );
          }
          signal?.throwIfAborted();
          checkPage();
          ensureStillActive(request, requestContext, view, contents);
          await evaluate(contents, clearSnapshot, {}).catch(() => {});
          return {
            ok: true,
            waitedMs: Date.now() - started,
            url: contents.getURL(),
            message:
              "Wait completed. Take a fresh browser_snapshot to read the page.",
          };
        }
        while (true) {
          signal?.throwIfAborted();
          checkPage();
          ensureStillActive(request, requestContext, view, contents);
          if (!contents.isLoadingMainFrame()) {
            let check;
            try {
              check = await evaluate(contents, checkWaitCondition, {
                text,
                textGone,
                urlContains,
              });
            } catch {
              // Retry transient script errors caused by an in-flight navigation/redirect.
              signal?.throwIfAborted();
              checkPage();
              ensureStillActive(request, requestContext, view, contents);
            }
            signal?.throwIfAborted();
            ensureStillActive(request, requestContext, view, contents);
            if (check?.matched)
              return {
                ok: true,
                matched: true,
                elapsedMs: Date.now() - started,
                url: check.url,
                message:
                  "Condition met. Take a fresh browser_snapshot to read the page.",
              };
          }
          const remaining = waitDeadline - Date.now();
          if (remaining <= 0) break;
          await new Promise((resolve) =>
            setTimeout(resolve, Math.min(100, remaining)),
          );
        }
        await evaluate(contents, clearSnapshot, {}).catch(() => {});
        return {
          ok: false,
          matched: false,
          timedOut: true,
          elapsedMs: Date.now() - started,
          url: contents.getURL(),
          message:
            "Timed out waiting for condition. Take a browser_snapshot to inspect the current page.",
        };
      }
      if (request.tool === "browser_scroll") {
        const hasDirection = args.direction !== undefined;
        const hasTo = args.to !== undefined;
        if (
          (!hasDirection && !hasTo) ||
          (hasDirection &&
            !["up", "down", "left", "right"].includes(args.direction)) ||
          (hasTo && !["top", "bottom"].includes(args.to)) ||
          (args.amount !== undefined &&
            (!Number.isInteger(args.amount) ||
              args.amount < 1 ||
              args.amount > 10000)) ||
          (hasAnyTargetField(args) && !hasCompleteTarget(args))
        )
          throw new Error("Invalid browser scroll arguments.");
        const result = await evaluate(contents, scrollPage, {
          args,
          context: requestContext,
        });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        return {
          ok: true,
          url: contents.getURL(),
          ...result,
          message:
            "Scrolled. Take a fresh browser_snapshot before the next action.",
        };
      }
      if (request.tool === "browser_select") {
        if (
          !hasCompleteTarget(args) ||
          (args.value === undefined && args.option === undefined) ||
          (args.value !== undefined &&
            (typeof args.value !== "string" || args.value.length > 1000)) ||
          (args.option !== undefined &&
            (typeof args.option !== "string" || args.option.length > 1000))
        )
          throw new Error("Invalid browser select arguments.");
        const selected = await evaluate(contents, selectOption, {
          args,
          context: requestContext,
        });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        if (
          selected &&
          typeof selected.point?.x === "number" &&
          typeof selected.point?.y === "number"
        ) {
          await evaluate(contents, agentCursorShow, {
            x: selected.point.x,
            y: selected.point.y,
            pulse: true,
          }).catch(() => {});
        }
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        return {
          ok: true,
          url: contents.getURL(),
          ...selected,
          message:
            "Selection updated. Take a fresh browser_snapshot before the next action.",
        };
      }
      if (request.tool === "browser_press_key") {
        if (hasAnyTargetField(args) && !hasCompleteTarget(args))
          throw new Error("Invalid browser key target.");
        const keySpec = resolveKeyPress(args.key, args.modifiers);
        if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
        const emulatedFocus =
          typeof contents.isFocused === "function"
            ? !contents.isFocused()
            : !view.getVisible();
        if (emulatedFocus) {
          await contents.debugger.sendCommand(
            "Emulation.setFocusEmulationEnabled",
            { enabled: true },
          );
          // Flush focus emulation to the renderer main thread on the same CDP pipe before focusing.
          await contents.debugger.sendCommand("Runtime.evaluate", {
            expression: "void 0",
          });
        }
        let focusPoint = null;
        try {
          if (hasAnyTargetField(args)) {
            focusPoint = await evaluate(contents, prepareAction, {
              args,
              context: requestContext,
              mode: "focus",
            });
          } else {
            await evaluate(contents, clearSnapshot, {});
          }
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          if (emulatedFocus) {
            await contents.debugger.sendCommand("Runtime.evaluate", {
              expression: "void 0",
            });
          }
          if (focusPoint && typeof focusPoint === "object") {
            await evaluate(contents, agentCursorShow, {
              x: focusPoint.x,
              y: focusPoint.y,
              pulse: false,
            }).catch(() => {});
          }
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          const { text, ...baseEvent } = keySpec;
          const nativeVirtualKeyCode = baseEvent.windowsVirtualKeyCode;
          await contents.debugger.sendCommand("Input.dispatchKeyEvent", {
            type: text ? "keyDown" : "rawKeyDown",
            ...baseEvent,
            ...(nativeVirtualKeyCode !== undefined
              ? { nativeVirtualKeyCode }
              : {}),
            ...(text ? { text, unmodifiedText: text } : {}),
          });
          await contents.debugger.sendCommand("Input.dispatchKeyEvent", {
            type: "keyUp",
            ...baseEvent,
            ...(nativeVirtualKeyCode !== undefined
              ? { nativeVirtualKeyCode }
              : {}),
          });
        } finally {
          if (emulatedFocus) {
            await contents.debugger
              .sendCommand("Emulation.setFocusEmulationEnabled", {
                enabled: false,
              })
              .catch(() => {});
          }
        }
        return {
          ok: true,
          url: contents.getURL(),
          key: args.key,
          message:
            "Key pressed. Take a fresh browser_snapshot before the next action.",
        };
      }
      if (
        !hasCompleteTarget(args) ||
        (request.tool === "browser_type" &&
          (typeof args.text !== "string" || args.text.length > 8000))
      )
        throw new Error("Invalid browser action.");
      const mode =
        request.tool === "browser_type"
          ? "type"
          : request.tool === "browser_hover"
            ? "hover"
            : "click";
      const point = await evaluate(contents, prepareAction, {
        args,
        context: requestContext,
        mode,
      });
      signal?.throwIfAborted();
      ensureStillActive(request, requestContext, view, contents);
      // CDP targets this WebContents even while another session is visible or focused.
      if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
      await evaluate(contents, agentCursorShow, {
        x: point.x,
        y: point.y,
        pulse: request.tool === "browser_click",
      }).catch(() => {});
      signal?.throwIfAborted();
      ensureStillActive(request, requestContext, view, contents);
      if (request.tool === "browser_type")
        await contents.debugger.sendCommand("Input.insertText", {
          text: args.text,
        });
      else if (request.tool === "browser_hover")
        await contents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          ...point,
        });
      else {
        await contents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mousePressed",
          button: "left",
          clickCount: 1,
          ...point,
        });
        await contents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          button: "left",
          clickCount: 1,
          ...point,
        });
      }
      return {
        ok: true,
        url: contents.getURL(),
        message:
          "Action completed. Take a fresh browser_snapshot before the next action.",
      };
    },
  };
}

module.exports = { createBrowserAutomation };
