// On-demand packaged smoke test runner, loaded only when a smoke report path is set.
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

async function smokeTest({
  app,
  url,
  dataDir,
  agentAuthToken,
  service,
  window,
  layout: _layout,
  desktopUpdater,
  smokeFile,
  Menu,
}) {
  const agentFetch = (path, init = {}) =>
    fetch(`${url}${path}`, {
      ...init,
      headers: {
        ...(agentAuthToken ? { "X-Grimoire-Token": agentAuthToken } : {}),
        ...init.headers,
      },
    });
  const health = await agentFetch("/api/health").then((r) => r.json());
  let workspaces = await agentFetch("/api/pi/workspaces").then((r) => r.json());
  if (workspaces.length === 0) {
    const path = join(dataDir, "workspace");
    mkdirSync(path, { recursive: true });
    const response = await agentFetch("/api/pi/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, name: "Smoke project" }),
    });
    if (response.status !== 201)
      throw new Error("Unable to register the smoke project.");
    workspaces = [await response.json()];
  }
  const smokeHeaders = {
    "Content-Type": "application/json",
    "X-Grimoire-Workspace": workspaces[0].id,
  };
  const providers = await agentFetch("/api/providers").then((r) => r.json());
  const previousChats = await agentFetch("/api/pi/threads", {
    headers: smokeHeaders,
  }).then((r) => r.json());
  const created = await agentFetch("/api/pi/threads", {
    method: "POST",
    headers: smokeHeaders,
    body: JSON.stringify({
      title: "Desktop smoke test",
      initialMessage: { content: "Hello" },
    }),
  });
  if (created.status !== 201)
    throw new Error(`Unable to create a Pi chat: ${await created.text()}`);
  const thread = await created.json();
  let completed;
  for (let attempt = 0; attempt < 100; attempt++) {
    completed = await agentFetch(`/api/pi/threads/${thread.metadata.id}`, {
      headers: smokeHeaders,
    }).then((r) => r.json());
    if (
      completed.metadata.status !== "running" &&
      completed.messages.some((m) => m.role === "assistant")
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (
    !completed.messages.some((m) => m.role === "assistant") ||
    completed.metadata.status === "running"
  )
    throw new Error("The packaged Pi demo did not finish a reply.");
  const sandbox = await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Sandbox smoke test timed out.")),
      30_000,
    );
    const listener = (message) => {
      if (message.type !== "sandbox-result") return;
      clearTimeout(timeout);
      service.removeListener("message", listener);
      resolve(message);
    };
    service.on("message", listener);
    service.postMessage({
      type: "smoke-sandbox",
      path: join(dataDir, "workspace"),
    });
  });
  const ui = await window.webContents
    .executeJavaScript(`new Promise((resolve, reject) => {
    let tries = 0;
    const timer = setInterval(() => {
      if (document.querySelector('.app-shell')) {
        clearInterval(timer);
        const sidebarTitlebar = document.querySelector('.sidebar-titlebar');
        const sidebarControl = document.querySelector('.collapse-sidebar, .desktop-sidebar-toggle');
        const region = (element) => element && getComputedStyle(element).getPropertyValue('-webkit-app-region');
        resolve({
          title: document.title,
          text: document.body.innerText,
          nodeIntegration: typeof require !== 'undefined',
          desktop: document.documentElement.dataset.desktop,
          headerDrag: region(document.querySelector('.topbar')),
          buttonDrag: region(document.querySelector('.new-chat-button')),
          sidebarTitlebarDrag: region(sidebarTitlebar),
          sidebarTitlebarBounds: sidebarTitlebar?.getBoundingClientRect().toJSON(),
          sidebarControlDrag: region(sidebarControl),
        });
      }
      else if (++tries > 100) { clearInterval(timer); reject(new Error('React UI did not render.')); }
    }, 100);
  })`);
  await window.webContents
    .capturePage()
    .then((image) => writeFileSync(`${smokeFile}.png`, image.toPNG()));
  if (
    health.status !== "ok" ||
    sandbox.exitCode !== 0 ||
    sandbox.output?.trim() !== "grimoire-sandbox-ok" ||
    ui.nodeIntegration ||
    ui.desktop !== (process.platform === "darwin" ? "macos" : "windows") ||
    (process.platform === "darwin" &&
      (ui.headerDrag !== "drag" ||
        ui.sidebarTitlebarDrag !== "drag" ||
        ui.sidebarTitlebarBounds?.top !== 0 ||
        ui.sidebarTitlebarBounds?.height !== 48 ||
        ui.sidebarTitlebarBounds?.width < 144 ||
        ui.sidebarControlDrag !== "no-drag" ||
        (ui.buttonDrag !== "none" && ui.buttonDrag !== "no-drag")))
  )
    throw new Error(
      `Desktop smoke test failed: ${JSON.stringify({ health, sandbox, ui })}`,
    );
  const report = {
    packaged: app.isPackaged,
    applicationMenu: Menu.getApplicationMenu() !== null,
    updates: desktopUpdater.snapshot(),
    arch: process.arch,
    electron: process.versions.electron,
    dataDir,
    url,
    health,
    workspaces,
    providers,
    previousChats,
    chat: completed,
    sandbox,
    ui,
    window: {
      bounds: window.getBounds(),
      contentBounds: window.getContentBounds(),
      controls:
        process.platform === "darwin" ? window.getWindowButtonPosition() : null,
    },
  };
  writeFileSync(smokeFile, JSON.stringify(report, null, 2));
  return report;
}

module.exports = { smokeTest };
