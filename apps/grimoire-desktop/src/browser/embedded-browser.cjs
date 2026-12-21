const {
  app,
  BrowserWindow,
  ipcMain,
  WebContentsView,
  session,
} = require("electron");
const { join } = require("node:path");
const { createBrowserSessions } = require("./browser-sessions.cjs");
const { BrowserPreferences } = require("./browser-preferences.cjs");
const { createBrowserAutomation } = require("./browser-tools.cjs");
const { createBrowserDiagnostics } = require("./browser-diagnostics.cjs");
const {
  createBrowserData,
  createDrawerStore,
  validateContext,
} = require("./browser-data.cjs");

const DEFAULT_TAB_ID = "main";

function browserUrl(value) {
  if (typeof value !== "string" || value.length > 8192)
    throw new Error("Invalid URL.");
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Only HTTP and HTTPS URLs are supported.");
  return url.href;
}

function normalizeTabId(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > 128)
    throw new Error("Invalid browser tab ID.");
  return value.trim();
}

function attachEmbeddedBrowser(window, origin, options = {}) {
  const preferences = new BrowserPreferences(
    options.preferencesPath ||
      join(app.getPath("userData"), "preferences.json"),
  );
  const data = createBrowserData({
    session,
    dataPath: app.getPath("sessionData"),
  });
  const drawers = createDrawerStore(app.getPath("sessionData"));
  let requestedVisible = false;
  let bounds;
  let pages;
  let captureHost;
  let captureQueue = Promise.resolve();
  const capturingViews = new WeakSet();
  const needsActiveCaptureHost = process.platform !== "darwin";
  const ensureCaptureHost = () => {
    if (!captureHost || captureHost.isDestroyed()) {
      captureHost = new BrowserWindow({
        show: false,
        x: 0,
        y: 0,
        width: 1280,
        height: 800,
        frame: false,
        skipTaskbar: true,
        focusable: false,
        ...(needsActiveCaptureHost ? { opacity: 0.01 } : {}),
        webPreferences: { backgroundThrottling: false },
      });
      if (needsActiveCaptureHost) captureHost.setIgnoreMouseEvents(true);
    }
    return captureHost;
  };
  const withCaptureSurface = (view, restore, fn) => {
    if (!view || view.webContents.isDestroyed() || view.getVisible())
      return fn();
    const run = async () => {
      if (view.webContents.isDestroyed() || window.isDestroyed())
        throw new Error("The browser context changed.");
      if (view.getVisible()) return fn();
      const host = ensureCaptureHost();
      const currentBounds = view.getBounds();
      const width = Math.max(320, currentBounds.width || 800);
      const height = Math.max(240, currentBounds.height || 600);
      host.setContentSize(width, height);
      capturingViews.add(view);
      window.contentView.removeChildView(view);
      host.contentView.addChildView(view);
      view.setBounds({ x: 0, y: 0, width, height });
      view.setVisible(true);
      if (needsActiveCaptureHost) {
        // Windows DWM does not composite hidden HWNDs; map an unfocused, nearly transparent host briefly.
        host.setPosition(0, 0);
        host.showInactive();
      }
      try {
        return await fn();
      } finally {
        if (!view.webContents.isDestroyed()) view.setVisible(false);
        if (needsActiveCaptureHost && !host.isDestroyed()) host.hide();
        if (!host.isDestroyed()) {
          try {
            host.contentView.removeChildView(view);
          } catch {
            // Ignore cleanup failures for a view that is already gone.
          }
        }
        capturingViews.delete(view);
        if (!window.isDestroyed() && !view.webContents.isDestroyed()) {
          window.contentView.addChildView(view);
          restore();
        }
      }
    };
    const next = captureQueue.then(run, run);
    captureQueue = next.catch(() => {});
    return next;
  };
  function createPage(binding) {
    const partition = data.partition(binding);
    let page;
    let browserSession;
    const tabs = new Map();
    const diagnosticsByContentsId = new Map();
    let activeTabId = DEFAULT_TAB_ID;
    let layout = drawers.load(binding);
    const pendingUrls = new Map(Object.entries(layout?.urls ?? {}));
    const saveLayout = (next) => {
      layout = drawers.save(
        binding,
        next,
        (id) => pendingUrls.get(id) ?? tabs.get(id)?.state.url,
      );
    };
    const denyDownload = (event) => event.preventDefault();
    const detachSessionListeners = (targetSession) => {
      if (!targetSession) return;
      targetSession.removeListener("will-download", denyDownload);
      if (targetSession.webRequest) {
        targetSession.webRequest.onSendHeaders(null);
        targetSession.webRequest.onCompleted(null);
        targetSession.webRequest.onErrorOccurred(null);
      }
    };
    const configureSession = () => {
      // Separate partitions prevent accepted certificate results from surviving a switch back to verification.
      const name = preferences.ignoreCertificateErrors
        ? `${partition}-unverified`
        : partition;
      data.register(name, binding);
      const selected = session.fromPartition(`persist:${name}`);
      selected.setCertificateVerifyProc(
        preferences.ignoreCertificateErrors
          ? (_request, callback) => callback(0)
          : null,
      );
      selected.setPermissionRequestHandler((_contents, _permission, callback) =>
        callback(false),
      );
      selected.setPermissionCheckHandler(() => false);
      selected.on("will-download", denyDownload);
      if (selected.webRequest) {
        const filter = { urls: ["http://*/*", "https://*/*"] };
        selected.webRequest.onSendHeaders(filter, (details) => {
          diagnosticsByContentsId
            .get(details.webContentsId)
            ?.recordRequestStart(details);
        });
        selected.webRequest.onCompleted(filter, (details) => {
          diagnosticsByContentsId
            .get(details.webContentsId)
            ?.recordRequestCompleted(details);
        });
        selected.webRequest.onErrorOccurred(filter, (details) => {
          diagnosticsByContentsId
            .get(details.webContentsId)
            ?.recordRequestError(details);
        });
      }
      return selected;
    };

    const emptyTabState = (id) => ({
      tabId: id,
      url: "",
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: false,
      errorCode: "",
      ignoreCertificateErrors: preferences.ignoreCertificateErrors,
    });

    const ensureTab = (id = DEFAULT_TAB_ID) => {
      let tab = tabs.get(id);
      if (!tab) {
        tab = {
          id,
          view: undefined,
          state: emptyTabState(id),
          diagnostics: createBrowserDiagnostics(),
        };
        tabs.set(id, tab);
      }
      return tab;
    };

    const activeTab = () => ensureTab(activeTabId);

    let agentTabId;
    let activityTimer;
    const sendState = (tab) => {
      if (
        pages.active() === page &&
        !window.isDestroyed() &&
        !window.webContents.isDestroyed()
      )
        window.webContents.send("grimoire:browser-state", {
          ...tab.state,
          agentTabId,
        });
    };

    const publishTab = (tab) => {
      if (tab.view && !tab.view.webContents.isDestroyed()) {
        const contents = tab.view.webContents;
        tab.state = {
          ...tab.state,
          tabId: tab.id,
          url: contents.getURL() || tab.state.url,
          title: contents.getTitle(),
          loading: contents.isLoadingMainFrame(),
          canGoBack: contents.navigationHistory.canGoBack(),
          canGoForward: contents.navigationHistory.canGoForward(),
        };
      }
      if (
        layout?.tabs.includes(tab.id) &&
        !pendingUrls.has(tab.id) &&
        (layout.urls[tab.id] ?? "") !== tab.state.url
      ) {
        try {
          saveLayout(layout);
        } catch {
          // Ignore cleanup failures for a view that is already gone.
        }
      }
      sendState(tab);
      return tab.state;
    };

    const positionTab = (tab) => {
      if (!tab.view || window.isDestroyed() || capturingViews.has(tab.view))
        return;
      const { width, height } = window.getContentBounds();
      const scale = window.webContents.getZoomFactor();
      const visible =
        pages.active() === page &&
        activeTabId === tab.id &&
        bounds &&
        requestedVisible &&
        !tab.state.error;
      const x = visible ? Math.max(0, Math.round(bounds.x * scale)) : 0;
      const y = visible ? Math.max(48, Math.round(bounds.y * scale)) : 48;
      const w = visible
        ? Math.min(Math.round(bounds.width * scale), width - x)
        : Math.max(320, width);
      const h = visible
        ? Math.min(Math.round(bounds.height * scale), height - y)
        : Math.max(240, height - y);
      tab.view.setBounds({
        x,
        y,
        width: Math.max(1, w),
        height: Math.max(1, h),
      });
      tab.view.setVisible(Boolean(visible && w > 0 && h > 0));
      if (visible && tab.view.webContents.debugger.isAttached())
        void tab.view.webContents.debugger
          .sendCommand("Emulation.clearDeviceMetricsOverride")
          .catch(() => {});
    };

    const position = () => {
      for (const tab of tabs.values()) positionTab(tab);
    };

    const clearTab = (id = activeTabId) => {
      pendingUrls.delete(id);
      const tab = ensureTab(id);
      if (tab.view) {
        const old = tab.view;
        tab.view = undefined;
        if (!old.webContents.isDestroyed()) {
          diagnosticsByContentsId.delete(old.webContents.id);
          window.contentView.removeChildView(old);
          old.webContents.close();
        } else {
          window.contentView.removeChildView(old);
        }
      }
      tab.diagnostics.reset();
      tab.state = emptyTabState(tab.id);
      return publishTab(tab);
    };

    const navigateTab = (value, id = activeTabId) => {
      const url = browserUrl(value);
      pendingUrls.delete(id);
      const tab = ensureTab(id);
      if (!tab.view) {
        browserSession ??= configureSession();
        tab.view = new WebContentsView({
          webPreferences: {
            session: browserSession,
            backgroundThrottling: false,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
          },
        });
        tab.view.setBackgroundColor("#fffdf9");
        tab.view.setVisible(false);
        window.contentView.addChildView(tab.view);
        const contents = tab.view.webContents;
        diagnosticsByContentsId.set(contents.id, tab.diagnostics);
        contents.on("console-message", (...args) =>
          tab.diagnostics.handleConsoleEvent(...args),
        );
        contents.on(
          "did-start-navigation",
          (details, _url, isInPlace, isMainFrame) => {
            const mainFrame =
              typeof details?.isMainFrame === "boolean"
                ? details.isMainFrame
                : Boolean(isMainFrame);
            const sameDocument =
              typeof details?.isSameDocument === "boolean"
                ? details.isSameDocument
                : Boolean(isInPlace);
            if (mainFrame && !sameDocument) tab.diagnostics.reset();
          },
        );
        for (const event of [
          "did-start-loading",
          "did-stop-loading",
          "did-navigate",
          "did-navigate-in-page",
          "page-title-updated",
        ])
          contents.on(event, () => publishTab(tab));
        contents.on(
          "did-fail-load",
          (_event, code, _description, _url, mainFrame) => {
            if (code === -3 || !mainFrame || tab.view?.webContents !== contents)
              return;
            tab.state.error = true;
            tab.state.errorCode = _description;
            positionTab(tab);
            publishTab(tab);
          },
        );
        contents.on("render-process-gone", () => {
          if (tab.view?.webContents !== contents) return;
          tab.state.error = true;
          positionTab(tab);
          publishTab(tab);
        });
        const guard = (event) => {
          try {
            browserUrl(event.url);
          } catch {
            event.preventDefault();
          }
        };
        contents.on("will-navigate", guard);
        contents.on("will-redirect", guard);
        contents.setWindowOpenHandler(({ url: target }) => {
          try {
            navigateTab(target, tab.id);
          } catch {
            // Ignore cleanup failures for a view that is already gone.
          }
          return { action: "deny" };
        });
      }
      tab.state = {
        ...tab.state,
        tabId: tab.id,
        url,
        error: false,
        errorCode: "",
        loading: true,
      };
      position();
      tab.view.webContents.loadURL(url).catch(() => {});
      return publishTab(tab);
    };

    const selectTab = (id) => {
      const targetId = normalizeTabId(id) || DEFAULT_TAB_ID;
      activeTabId = targetId;
      const tab = ensureTab(targetId);
      if (!tab.view && pendingUrls.has(targetId))
        return navigateTab(pendingUrls.get(targetId), targetId);
      position();
      return publishTab(tab);
    };

    const closeTab = (id) => {
      const targetId = normalizeTabId(id) || activeTabId;
      if (agentTabId === targetId) {
        clearTimeout(activityTimer);
        agentTabId = undefined;
      }
      pendingUrls.delete(targetId);
      const tab = tabs.get(targetId);
      if (tab?.view) {
        const old = tab.view;
        tab.view = undefined;
        if (!old.webContents.isDestroyed())
          diagnosticsByContentsId.delete(old.webContents.id);
        if (!window.isDestroyed()) window.contentView.removeChildView(old);
        if (!old.webContents.isDestroyed()) old.webContents.close();
      }
      tab?.diagnostics.reset();
      tabs.delete(targetId);
      if (activeTabId === targetId) {
        const fallback = tabs.keys().next().value || DEFAULT_TAB_ID;
        activeTabId = fallback;
      }
      position();
      return publishTab(activeTab());
    };

    const publish = () => ({ ...publishTab(activeTab()), agentTabId });
    const navigate = (value) => navigateTab(value, activeTabId);
    const clear = () => clearTab(activeTabId);

    const automation = createBrowserAutomation({
      getView: () => ensureTab(DEFAULT_TAB_ID).view,
      getState: () => ensureTab(DEFAULT_TAB_ID).state,
      getDiagnostics: () => ensureTab(DEFAULT_TAB_ID).diagnostics,
      withCaptureSurface: (view, fn) =>
        withCaptureSurface(
          view,
          () => positionTab(ensureTab(DEFAULT_TAB_ID)),
          fn,
        ),
      navigate: (value) => {
        activeTabId = DEFAULT_TAB_ID;
        return navigateTab(value, DEFAULT_TAB_ID);
      },
      reload: () => {
        activeTabId = DEFAULT_TAB_ID;
        const tab = ensureTab(DEFAULT_TAB_ID);
        if (tab.view && !tab.view.webContents.isDestroyed()) {
          tab.state.error = false;
          tab.state.errorCode = "";
          position();
          tab.view.webContents.reload();
        }
        return publishTab(tab);
      },
      back: () => {
        activeTabId = DEFAULT_TAB_ID;
        const tab = ensureTab(DEFAULT_TAB_ID);
        if (tab.view && !tab.view.webContents.isDestroyed()) {
          tab.state.error = false;
          tab.state.errorCode = "";
          position();
          tab.view.webContents.navigationHistory.goBack();
        }
        return publishTab(tab);
      },
      forward: () => {
        activeTabId = DEFAULT_TAB_ID;
        const tab = ensureTab(DEFAULT_TAB_ID);
        if (tab.view && !tab.view.webContents.isDestroyed()) {
          tab.state.error = false;
          tab.state.errorCode = "";
          position();
          tab.view.webContents.navigationHistory.goForward();
        }
        return publishTab(tab);
      },
      show: () => {
        clearTimeout(activityTimer);
        agentTabId = DEFAULT_TAB_ID;
        sendState(ensureTab(agentTabId));
        activeTabId = DEFAULT_TAB_ID;
        position();
        if (pages.active() === page)
          window.webContents.send("grimoire:browser-open");
      },
    });
    automation.bind(binding);
    ensureTab(DEFAULT_TAB_ID);
    page = {
      publish,
      publishTab,
      position,
      navigate,
      navigateTab,
      clear,
      clearTab,
      selectTab,
      get layout() {
        return layout;
      },
      saveLayout(context, next) {
        if (
          context?.workspace !== binding.workspace ||
          context?.threadId !== binding.threadId
        )
          throw new Error("The browser context changed.");
        if (!layout && next?.tabs?.length === 0) return;
        saveLayout(next);
      },
      closeTab,
      activeTab,
      getTab: ensureTab,
      bind(context) {
        data.rebind(partition, context);
        binding = context;
        automation.bind(context);
      },
      async execute(request, signal) {
        try {
          return await automation.execute(request, signal);
        } finally {
          // Session requests run serially. Keep quick actions visible between calls.
          if (agentTabId) {
            clearTimeout(activityTimer);
            activityTimer = setTimeout(() => {
              agentTabId = undefined;
              sendState(activeTab());
            }, 800);
          }
        }
      },
      get view() {
        return activeTab().view;
      },
      get state() {
        return activeTab().state;
      },
      async configure() {
        const previousUrls = [...tabs.values()].map((tab) => ({
          id: tab.id,
          url: tab.state.url,
        }));
        for (const tab of tabs.values()) clearTab(tab.id);
        if (!browserSession) return;
        detachSessionListeners(browserSession);
        await browserSession.closeAllConnections();
        browserSession = configureSession();
        for (const entry of previousUrls) {
          if (entry.url) navigateTab(entry.url, entry.id);
        }
      },
      dispose() {
        clearTimeout(activityTimer);
        agentTabId = undefined;
        automation.bind({ workspace: "", threadId: null });
        detachSessionListeners(browserSession);
        diagnosticsByContentsId.clear();
        const closing = [];
        for (const tab of tabs.values()) {
          const previous = tab.view;
          tab.view = undefined;
          if (!previous || previous.webContents.isDestroyed()) continue;
          if (!window.isDestroyed())
            window.contentView.removeChildView(previous);
          closing.push(
            new Promise((resolve) => {
              previous.webContents.once("destroyed", resolve);
              previous.webContents.close({ waitForBeforeUnload: false });
            }),
          );
        }
        tabs.clear();
        return Promise.all(closing).then(() => undefined);
      },
    };
    return page;
  }
  pages = createBrowserSessions(createPage);
  const current = () =>
    pages.active() || pages.bind({ workspace: "", threadId: null });
  ipcMain.handle("grimoire:browser-command", async (event, command) => {
    if (
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      new URL(event.senderFrame.url).origin !== origin
    )
      throw new Error("Untrusted browser command.");
    if (!command || typeof command !== "object")
      throw new Error("Invalid browser command.");
    const page = current();
    const tabId = normalizeTabId(command.tabId);
    switch (command.action) {
      case "bind": {
        const selected = pages.bind(command.context);
        for (const entry of pages.values()) entry.position();
        return { ...selected.publish(), layout: selected.layout };
      }
      case "save-layout":
        page.saveLayout(command.context, command.layout);
        return page.state;
      case "select-tab":
        return page.selectTab(tabId);
      case "close-tab":
        return page.closeTab(tabId);
      case "state":
        return page.publish();
      case "settings": {
        if (options.updatePreferences) {
          await options.updatePreferences({
            ignoreCertificateErrors: command.ignoreCertificateErrors,
          });
        } else {
          preferences.setIgnoreCertificateErrors(
            command.ignoreCertificateErrors,
          );
          await Promise.all(pages.values().map((entry) => entry.configure()));
        }
        return current().publish();
      }
      case "bounds":
        if (command.bounds) {
          if (
            !["x", "y", "width", "height"].every((key) =>
              Number.isFinite(command.bounds[key]),
            )
          )
            throw new Error("Invalid browser bounds.");
          bounds = command.bounds;
        }
        requestedVisible = command.visible === true;
        for (const entry of pages.values()) entry.position();
        return page.activeTab().state;
      case "navigate":
        return page.navigateTab(command.url, tabId || page.activeTab().id);
      case "back": {
        const tab = tabId ? page.getTab(tabId) : page.activeTab();
        if (tab.view?.webContents.navigationHistory.canGoBack())
          tab.view.webContents.navigationHistory.goBack();
        return page.publishTab(tab);
      }
      case "forward": {
        const tab = tabId ? page.getTab(tabId) : page.activeTab();
        if (tab.view?.webContents.navigationHistory.canGoForward())
          tab.view.webContents.navigationHistory.goForward();
        return page.publishTab(tab);
      }
      case "reload": {
        const tab = tabId ? page.getTab(tabId) : page.activeTab();
        if (tab.view) {
          tab.state.error = false;
          page.position();
          tab.view.webContents.reload();
        }
        return page.publishTab(tab);
      }
      case "clear":
        return page.clearTab(tabId || page.activeTab().id);
      default:
        throw new Error("Unsupported browser command.");
    }
  });
  window.webContents.on("did-start-navigation", (event) => {
    if (event.isMainFrame) {
      requestedVisible = false;
      for (const entry of pages.values()) entry.position();
    }
  });
  window.on("closed", () => {
    ipcMain.removeHandler("grimoire:browser-command");
    for (const entry of pages.values()) entry.dispose();
    if (captureHost && !captureHost.isDestroyed()) captureHost.destroy();
  });
  return {
    execute: (request, signal) => pages.execute(request, signal),
    clearCache: () => data.clearCache(),
    async clearData(context) {
      validateContext(context);
      const restore = await pages.remove(context);
      try {
        await data.clear(context);
        drawers.clear(context);
      } catch (error) {
        restore();
        current().publish();
        throw error;
      }
      current().publish();
    },
    async applyPreferences(value) {
      if (
        preferences.applyIgnoreCertificateErrors(value.ignoreCertificateErrors)
      )
        await Promise.all(pages.values().map((entry) => entry.configure()));
      current().publish();
    },
  };
}

module.exports = { attachEmbeddedBrowser, browserUrl };
