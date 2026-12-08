const { app, ipcMain, WebContentsView, session } = require("electron");
const { join } = require("node:path");
const { createBrowserSessions } = require("./browser-sessions.cjs");
const { BrowserPreferences } = require("./browser-preferences.cjs");
const { createBrowserAutomation } = require("./browser-tools.cjs");
const { createBrowserData, validateContext } = require("./browser-data.cjs");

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
  let requestedVisible = false;
  let bounds;
  let pages;
  function createPage(binding) {
    const partition = data.partition(binding);
    let page;
    let browserSession;
    const tabs = new Map();
    let activeTabId = DEFAULT_TAB_ID;
    const denyDownload = (event) => event.preventDefault();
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
        tab = { id, view: undefined, state: emptyTabState(id) };
        tabs.set(id, tab);
      }
      return tab;
    };

    const activeTab = () => ensureTab(activeTabId);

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
        pages.active() === page &&
        !window.isDestroyed() &&
        !window.webContents.isDestroyed()
      )
        window.webContents.send("grimoire:browser-state", tab.state);
      return tab.state;
    };

    const positionTab = (tab) => {
      if (!tab.view || window.isDestroyed()) return;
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
      const tab = ensureTab(id);
      if (tab.view) {
        const old = tab.view;
        tab.view = undefined;
        window.contentView.removeChildView(old);
        if (!old.webContents.isDestroyed()) old.webContents.close();
      }
      tab.state = emptyTabState(tab.id);
      return publishTab(tab);
    };

    const navigateTab = (value, id = activeTabId) => {
      const url = browserUrl(value);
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
          } catch {}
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
      position();
      return publishTab(tab);
    };

    const closeTab = (id) => {
      const targetId = normalizeTabId(id) || activeTabId;
      const tab = tabs.get(targetId);
      if (tab?.view) {
        const old = tab.view;
        tab.view = undefined;
        if (!window.isDestroyed()) window.contentView.removeChildView(old);
        if (!old.webContents.isDestroyed()) old.webContents.close();
      }
      tabs.delete(targetId);
      if (activeTabId === targetId) {
        const fallback = tabs.keys().next().value || DEFAULT_TAB_ID;
        activeTabId = fallback;
      }
      position();
      return publishTab(activeTab());
    };

    const publish = () => publishTab(activeTab());
    const navigate = (value) => navigateTab(value, activeTabId);
    const clear = () => clearTab(activeTabId);

    const automation = createBrowserAutomation({
      getView: () => ensureTab(DEFAULT_TAB_ID).view,
      getState: () => ensureTab(DEFAULT_TAB_ID).state,
      navigate: (value) => {
        activeTabId = DEFAULT_TAB_ID;
        return navigateTab(value, DEFAULT_TAB_ID);
      },
      show: () => {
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
      closeTab,
      activeTab,
      getTab: ensureTab,
      bind(context) {
        data.rebind(partition, context);
        binding = context;
        automation.bind(context);
      },
      execute: (request, signal) => automation.execute(request, signal),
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
        browserSession.removeListener("will-download", denyDownload);
        await browserSession.closeAllConnections();
        browserSession = configureSession();
        for (const entry of previousUrls) {
          if (entry.url) navigateTab(entry.url, entry.id);
        }
      },
      dispose() {
        automation.bind({ workspace: "", threadId: null });
        browserSession?.removeListener("will-download", denyDownload);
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
        return selected.publish();
      }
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
  });
  return {
    execute: (request, signal) => pages.execute(request, signal),
    clearCache: () => data.clearCache(),
    async clearData(context) {
      validateContext(context);
      const restore = await pages.remove(context);
      try {
        await data.clear(context);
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
