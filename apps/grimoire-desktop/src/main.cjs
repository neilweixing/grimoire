const {
  app,
  BrowserWindow,
  dialog,
  Menu,
  ipcMain,
  shell,
  autoUpdater: nativeUpdater,
  utilityProcess,
  clipboard,
  nativeTheme,
  safeStorage,
} = require("electron");
const { join, isAbsolute, dirname, basename, resolve } = require("node:path");
const {
  createAgentToken,
  injectAgentAuthHeader,
} = require("../dist/profile/agent-auth.cjs");
const {
  readFileSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  watch,
} = require("node:fs");
const { attachEmbeddedBrowser } = require("./browser/embedded-browser.cjs");
const { attachClipboardBridge } = require("./bridges/clipboard.cjs");
const {
  attachAppBridge,
  minimizeOnClose,
} = require("./bridges/app-controls.cjs");
const {
  desktopDataDirectory,
  migrateDesktopData,
  desktopLayout,
  migrateDesktopLayout,
} = require("./profile/data-directory.cjs");
const { autoUpdater } = require("electron-updater");
const {
  createDesktopUpdater,
  attachUpdateBridge,
} = require("./updates/updater.cjs");
const { createRotatingLog } = require("./profile/rotating-log.cjs");

const { createCacheCleanup } = require("./browser/cache-cleanup.cjs");
const { waitForLocalUpdate } = require("./updates/macos-update.cjs");

const development = !app.isPackaged && process.env.GRIMOIRE_DESKTOP_DEV === "1";
app.setName(development ? "Grimoire Dev" : "Grimoire");
const legacyDataDir = app.getPath("userData");
const dataOverride = process.env.GRIMOIRE_DESKTOP_USER_DATA;
const dataDir = desktopDataDirectory({
  override: dataOverride,
  development,
  legacy: legacyDataDir,
});
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const layout = desktopLayout(dataDir);
mkdirSync(layout.logs, { recursive: true, mode: 0o700 });
// Keep the original lock location so older installed versions cannot run during migration.
app.setPath("userData", dataDir);
const desktopLog = createRotatingLog(join(layout.logs, "desktop.log"));
const log = (message) => {
  const line = `${new Date().toISOString()} ${message}\n`;
  desktopLog.write(line.endsWith("\n") ? line : `${line}\n`);
  if (development) process.stdout.write(`[agent] ${message}\n`);
};
let service;
let agentAuthToken;
let browserAutomation;
let cacheCleanup;
let window;
let url;
let quitting = false;
let quitPending = false;
let folderOpen = false;
let agentWatcher;
let agentReloadTimer;
let agentRestarts = Promise.resolve();
let desktopUpdater;
const stoppingServices = new WeakSet();
const smokeFile = process.env.GRIMOIRE_DESKTOP_SMOKE_REPORT;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  try {
    if (!development && !dataOverride)
      migrateDesktopData(legacyDataDir, dataDir);
    migrateDesktopLayout(dataDir);
    app.setPath("userData", layout.desktop);
    app.setPath("sessionData", layout.desktop);
    app.whenReady().then(start).catch(fail);
  } catch (error) {
    fail(error);
  }
}

async function start() {
  if (
    app.isPackaged &&
    process.platform === "darwin" &&
    (await waitForLocalUpdate(dataDir, resolve(app.getAppPath(), "../../..")))
  ) {
    app.relaunch();
    app.exit(0);
    return;
  }
  const systemLanguage =
    app.getPreferredSystemLanguages()[0] ?? app.getLocale();
  Menu.setApplicationMenu(
    process.platform === "win32"
      ? null
      : Menu.buildFromTemplate([
          {
            label: "Grimoire",
            submenu: [
              { role: "about" },
              {
                id: "check-for-updates",
                label: systemLanguage.startsWith("zh")
                  ? "检查更新…"
                  : "Check for Updates…",
                visible: process.platform === "darwin",
                enabled: false,
                click: () => {
                  if (!window || window.isDestroyed() || quitting) return;
                  if (window.isMinimized()) window.restore();
                  window.show();
                  window.focus();
                  window.webContents.send("grimoire:update-check");
                },
              },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
          { role: "editMenu" },
          { role: "viewMenu" },
          { role: "windowMenu" },
        ]),
  );
  const agentUrl = await startAgent();
  url = development ? process.env.GRIMOIRE_DESKTOP_DEV_URL : agentUrl;
  if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url))
    throw new Error("Invalid local desktop URL.");
  desktopUpdater = createDesktopUpdater({
    app,
    updater: autoUpdater,
    nativeUpdater,
    getWindow: () => window,
    shell,
    log,
    dataDir,
    beforeInstall: async () => {
      cacheCleanup?.dispose();
      await stopAgent(service);
      quitting = true;
      agentWatcher?.close();
      clearTimeout(agentReloadTimer);
    },
    onInstallFailure: () => {
      app.relaunch();
      app.exit(1);
    },
  });
  ipcMain.handle("grimoire:secrets-available", async () => {
    try {
      return await safeStorage.isAsyncEncryptionAvailable();
    } catch {
      return false;
    }
  });
  ipcMain.handle("grimoire:secrets-encrypt", async (_event, plain) => {
    if (typeof plain !== "string") throw new Error("Invalid secret.");
    const encrypted = await safeStorage.encryptStringAsync(plain);
    return Buffer.from(encrypted).toString("base64");
  });
  ipcMain.handle("grimoire:secrets-decrypt", async (_event, ciphertext) => {
    if (typeof ciphertext !== "string") throw new Error("Invalid secret.");
    const decrypted = await safeStorage.decryptStringAsync(
      Buffer.from(ciphertext, "base64"),
    );
    return decrypted.result;
  });
  attachUpdateBridge(
    ipcMain,
    desktopUpdater,
    () => window,
    () => new URL(url).origin,
  );
  attachClipboardBridge(
    ipcMain,
    clipboard,
    () => window,
    () => new URL(url).origin,
  );
  cacheCleanup = createCacheCleanup({
    clear: async () => {
      if (!browserAutomation)
        throw new Error("The browser window is not ready.");
      await browserAutomation.clearCache();
    },
    statePath: join(layout.desktop, "cache-cleanup.json"),
    log,
  });
  attachAppBridge(
    ipcMain,
    app,
    () => window,
    () => new URL(url).origin,
    {
      clearCache: () => cacheCleanup.clearNow(),
      openExternal: (url) => shell.openExternal(url),
    },
  );
  await openWindow();
  let cleanupDays = 7;
  try {
    cleanupDays =
      JSON.parse(readFileSync(join(layout.config, "preferences.json"), "utf8"))
        .cacheCleanupDays ?? 7;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  cacheCleanup.setDays(
    Number.isInteger(cleanupDays) && cleanupDays >= 0 && cleanupDays <= 365
      ? cleanupDays
      : 7,
  );
  if (!smokeFile) desktopUpdater.start();
  if (development) {
    publishDevState(agentUrl);
    agentWatcher = watch(
      dirname(process.env.GRIMOIRE_DESKTOP_AGENT_ENTRY),
      (_event, filename) => {
        if (filename !== basename(process.env.GRIMOIRE_DESKTOP_AGENT_ENTRY))
          return;
        clearTimeout(agentReloadTimer);
        agentReloadTimer = setTimeout(() => {
          agentRestarts = agentRestarts
            .then(async () => {
              if (quitting) return;
              console.log(
                "[desktop-dev] Restarting Pi after successful build...",
              );
              await stopAgent(service);
              if (quitting) return;
              const nextUrl = await startAgent();
              if (quitting) return;
              publishDevState(nextUrl);
              window?.webContents.reload();
            })
            .catch((error) =>
              console.error(
                "[desktop-dev] Pi restart failed; fix the source to retry.",
                error,
              ),
            );
        }, 150);
      },
    );
    process.once("SIGTERM", () => app.quit());
    process.once("SIGINT", () => app.quit());
  }
  if (smokeFile) await smokeTest();
}

function publishDevState(agentUrl) {
  writeFileSync(
    join(dataDir, "dev-state.json"),
    JSON.stringify(
      {
        pid: process.pid,
        agentPid: service.pid,
        url,
        agentUrl,
        dataDir,
      },
      null,
      2,
    ),
  );
}

async function stopAgent(child) {
  if (!child || !child.pid) return;
  stoppingServices.add(child);
  await new Promise((resolve) => {
    const timeout = setTimeout(() => child.kill(), 5000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.postMessage({ type: "shutdown" });
  });
}

async function startAgent() {
  const resources = app.isPackaged
    ? process.resourcesPath
    : join(__dirname, "../stage");
  const entry = development
    ? process.env.GRIMOIRE_DESKTOP_AGENT_ENTRY
    : join(resources, "agent/dist/desktop.js");
  agentAuthToken = createAgentToken();
  const child = utilityProcess.fork(entry, [], {
    cwd: dataDir,
    env: {
      ...process.env,
      GRIMOIRE_DESKTOP_DEV: development ? "1" : "0",
      GRIMOIRE_AGENT_TOKEN: agentAuthToken,
      GRIMOIRE_DESKTOP_DATA: dataDir,
      GRIMOIRE_DESKTOP_CONFIG: layout.config,
      GRIMOIRE_DESKTOP_WEB: join(resources, "web"),
      PATH:
        process.platform === "win32"
          ? process.env.PATH
          : `${process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin"}:/opt/homebrew/bin:/usr/local/bin`,
    },
    serviceName: "Grimoire Agent",
    stdio: "pipe",
    execArgv: development
      ? [
          `--inspect=127.0.0.1:${process.env.GRIMOIRE_DESKTOP_AGENT_INSPECT_PORT}`,
          "--enable-source-maps",
        ]
      : [],
  });
  service = child;
  const browserRequests = new Map();
  child.on("message", (message) => {
    if (message.type === "preferences-change") {
      const preferences = message.preferences;
      Promise.resolve()
        .then(async () => {
          if (
            !preferences ||
            !["light", "dark"].includes(preferences.appearance) ||
            typeof preferences.ignoreCertificateErrors !== "boolean"
          )
            throw new Error("Invalid desktop preferences.");
          nativeTheme.themeSource = preferences.appearance;
          window?.setBackgroundColor(
            preferences.appearance === "dark" ? "#282c34" : "#fcfaf7",
          );
          await browserAutomation?.applyPreferences(preferences);
          cacheCleanup?.setDays(preferences.cacheCleanupDays ?? 7);
        })
        .then(
          () =>
            child.pid &&
            child.postMessage({ type: "preferences-result", id: message.id }),
          (error) =>
            child.pid &&
            child.postMessage({
              type: "preferences-result",
              id: message.id,
              error: error.message,
            }),
        );
      return;
    }
    if (message.type === "browser-data-clear") {
      Promise.resolve()
        .then(() => {
          if (!browserAutomation)
            throw new Error("The browser window is not ready.");
          return browserAutomation.clearData(message.context);
        })
        .then(
          () =>
            child.pid &&
            child.postMessage({ type: "browser-result", id: message.id }),
          (error) =>
            child.pid &&
            child.postMessage({
              type: "browser-result",
              id: message.id,
              error: error.message,
            }),
        );
      return;
    }
    if (message.type === "secrets-available") {
      Promise.resolve()
        .then(() => safeStorage.isAsyncEncryptionAvailable())
        .then(
          (value) => {
            if (child.pid)
              child.postMessage({
                type: "secrets-result",
                id: message.id,
                value: Boolean(value),
              });
          },
          () => {
            if (child.pid)
              child.postMessage({
                type: "secrets-result",
                id: message.id,
                value: false,
              });
          },
        );
      return;
    }
    if (message.type === "secrets-encrypt") {
      Promise.resolve()
        .then(async () =>
          Buffer.from(
            await safeStorage.encryptStringAsync(message.plain),
          ).toString("base64"),
        )
        .then(
          (value) => {
            if (child.pid)
              child.postMessage({
                type: "secrets-result",
                id: message.id,
                value,
              });
          },
          (error) => {
            if (child.pid)
              child.postMessage({
                type: "secrets-result",
                id: message.id,
                error: error.message,
              });
          },
        );
      return;
    }
    if (message.type === "secrets-decrypt") {
      Promise.resolve()
        .then(async () =>
          safeStorage.decryptStringAsync(
            Buffer.from(message.ciphertext, "base64"),
          ),
        )
        .then(
          (value) => {
            if (child.pid)
              child.postMessage({
                type: "secrets-result",
                id: message.id,
                value: value.result,
              });
          },
          (error) => {
            if (child.pid)
              child.postMessage({
                type: "secrets-result",
                id: message.id,
                error: error.message,
              });
          },
        );
      return;
    }
    if (message.type === "browser-cancel")
      browserRequests.get(message.id)?.abort();
    if (message.type !== "browser-request") return;
    const abort = new AbortController();
    browserRequests.set(message.id, abort);
    Promise.resolve()
      .then(() => {
        if (!browserAutomation)
          throw new Error("The browser window is not ready.");
        return browserAutomation.execute(message.request, abort.signal);
      })
      .then(
        (result) => {
          if (child.pid)
            child.postMessage({
              type: "browser-result",
              id: message.id,
              result,
            });
        },
        (error) => {
          if (child.pid)
            child.postMessage({
              type: "browser-result",
              id: message.id,
              error: error.message,
            });
        },
      )
      .finally(() => browserRequests.delete(message.id));
  });
  child.once("exit", () => {
    for (const abort of browserRequests.values()) abort.abort();
    browserRequests.clear();
  });
  child.stdout?.on("data", (data) => log(data.toString()));
  child.stderr?.on("data", (data) => log(data.toString()));
  child.on("exit", (code) => {
    log(`Agent exited (${code}).`);
    if (!quitting && !stoppingServices.has(child)) {
      if (development)
        console.error(
          `[desktop-dev] Pi stopped (${code}); waiting for a source change.`,
        );
      else fail(new Error(`The local Agent stopped (${code}).`));
    }
  });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () =>
        reject(new Error("The local Agent did not start within 30 seconds.")),
      30_000,
    );
    child.on("message", (message) => {
      if (message.type === "ready") {
        clearTimeout(timeout);
        resolve(message.url);
      }
      if (message.type === "select-folder") selectFolder(message);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Agent startup failed (${code}).`));
    });
  });
}

async function openWindow() {
  let appearance = "light";
  try {
    appearance =
      JSON.parse(readFileSync(join(layout.config, "preferences.json"), "utf8"))
        .appearance === "dark"
        ? "dark"
        : "light";
  } catch {
    // Preferences may not exist yet; fall back to the default appearance.
  }
  nativeTheme.themeSource = appearance;
  window = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 820,
    minHeight: 600,
    title: "Grimoire",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 8, y: 16 } }
      : {}),
    backgroundColor: appearance === "dark" ? "#282c34" : "#fcfaf7",
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const appOrigin = new URL(url).origin;
  window.webContents.session.webRequest.onBeforeSendHeaders(
    (details, callback) => {
      callback(
        injectAgentAuthHeader(details, {
          token: agentAuthToken,
          windowWebContentsId: window?.webContents.id,
          appOrigin,
        }),
      );
    },
  );
  browserAutomation = attachEmbeddedBrowser(window, new URL(url).origin, {
    preferencesPath: join(layout.config, "preferences.json"),
    updatePreferences: async (patch) => {
      const response = await fetch(`${url}/api/preferences`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(agentAuthToken ? { "X-Grimoire-Token": agentAuthToken } : {}),
        },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error("Could not save browser preferences.");
      return response.json();
    },
  });
  window.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== new URL(url).origin) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  minimizeOnClose(window, () => quitting);
  window.on("closed", () => {
    window = undefined;
  });
  await window.loadURL(url);
  const checkUpdates =
    Menu.getApplicationMenu()?.getMenuItemById("check-for-updates");
  if (checkUpdates) checkUpdates.enabled = true;
  window.show();
}

async function selectFolder({ id, initialPath, locale }) {
  if (folderOpen)
    return service?.postMessage({ type: "folder-result", id, path: null });
  folderOpen = true;
  try {
    const result = await dialog.showOpenDialog(window, {
      title: locale?.startsWith("zh")
        ? "选择项目文件夹"
        : "Choose a project folder",
      defaultPath:
        typeof initialPath === "string" &&
        isAbsolute(initialPath) &&
        existsSync(initialPath)
          ? initialPath
          : app.getPath("home"),
      properties: ["openDirectory"],
    });
    service?.postMessage({
      type: "folder-result",
      id,
      path: result.canceled ? null : (result.filePaths[0] ?? null),
    });
  } catch (error) {
    log(String(error));
    service?.postMessage({ type: "folder-result", id, path: null });
  } finally {
    folderOpen = false;
  }
}

async function smokeTest() {
  const { smokeTest: runSmoke } = require("./profile/smoke-runner.cjs");
  await runSmoke({
    app,
    url,
    dataDir,
    agentAuthToken,
    service,
    window,
    layout,
    desktopUpdater,
    smokeFile,
    Menu,
  });
  app.quit();
}

function fail(error) {
  if (quitting) return;
  quitting = true;
  log(error.stack || String(error));
  if (smokeFile)
    writeFileSync(smokeFile, JSON.stringify({ error: String(error) }));
  else if (development) console.error(error);
  else
    dialog.showErrorBox(
      "Grimoire",
      `Unable to start Grimoire.\n${error.message}\n\nLog: ${join(layout.logs, "desktop.log")}`,
    );
  app.exit(1);
}
app.on("activate", () => {
  if (quitting) return;
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  } else if (url) openWindow().catch(fail);
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", (event) => {
  if (quitting && !quitPending) return;
  event.preventDefault();
  if (quitPending) return;
  quitting = true;
  quitPending = true;
  void (async () => {
    try {
      // Arm the detached installer before stopping services; it waits for this PID.
      await desktopUpdater?.installOnQuit();
      cacheCleanup?.dispose();
      agentWatcher?.close();
      clearTimeout(agentReloadTimer);
      await stopAgent(service);
      desktopLog.close();
      quitPending = false;
      app.quit();
    } catch (error) {
      quitting = false;
      quitPending = false;
      log(`Unable to prepare application quit: ${error.message}`);
    }
  })();
});
