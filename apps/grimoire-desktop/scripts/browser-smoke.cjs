const { app, BrowserWindow, ipcMain, session } = require("electron");
const { createServer } = require("node:http");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const {
  attachEmbeddedBrowser,
} = require("../src/browser/embedded-browser.cjs");
const {
  browserPartition,
  createBrowserData,
} = require("../src/browser/browser-data.cjs");
const data = mkdtempSync(join(tmpdir(), "grimoire-session-browser-"));
app.setPath("userData", data);
const handlers = new Map();
const original = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (name, fn) => {
  handlers.set(name, fn);
  original(name, fn);
};
let server, window;
let assetRequests = 0;
const timeout = setTimeout(() => {
  console.error("Browser isolation test timed out");
  app.exit(1);
}, 30000);
app
  .whenReady()
  .then(async () => {
    server = createServer((req, res) => {
      if (req.url === "/cached-resource") {
        assetRequests++;
        res.setHeader("Cache-Control", "public, max-age=31536000");
        res.end("cached resource");
        return;
      }
      if (req.url?.startsWith("/api/fail")) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "boom" }));
        return;
      }
      if (req.url === "/page2") {
        res.setHeader("Content-Type", "text/html");
        res.end(
          '<!doctype html><title>Second page</title><h1>Second page</h1><a href="/">Back home</a>',
        );
        return;
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        [
          "<!doctype html><title>Session test</title><style>body{margin:0}#pane{height:90px;overflow-y:auto;border:1px solid #ccc}#pane-spacer{height:300px}#spacer{height:1200px}</style>",
          '<label>Name<input id="name" aria-label="Name"></label>',
          '<label>Password<input id="pw" type="password" aria-label="Password"></label>',
          '<label>Theme<select id="theme" aria-label="Theme"><option value="warm">Warm</option><option value="dark">Dark</option></select></label>',
          '<div role="tab" aria-selected="true" tabindex="0">Overview</div>',
          "<button id=\"save\" onclick=\"localStorage.setItem('name',document.getElementById('name').value)\">Save</button>",
          "<button id=\"hover-btn\" onmouseenter=\"document.getElementById('status').textContent='Hovered'\">Hover target</button>",
          "<button id=\"async-btn\" onclick=\"setTimeout(()=>{document.getElementById('status').textContent='Async ready'},120)\">Load async</button>",
          "<button id=\"diag-btn\" onclick=\"console.warn('diag-warn');console.error('diag-error');fetch('/api/fail?token=supersecret&page=2').then(()=>{document.getElementById('status').textContent='Diag done'})\">Trigger diagnostics</button>",
          '<a id="next-link" href="/page2">Go page 2</a>',
          '<div id="status">Idle</div>',
          '<div id="pane"><button id="pane-top">Pane top</button><div id="pane-spacer"></div><button id="pane-bottom">Pane bottom</button></div>',
          '<div id="spacer"></div>',
          '<button id="bottom-btn">Bottom action</button>',
          '<script>document.getElementById("name").value=localStorage.getItem("name")||"";document.getElementById("name").addEventListener("keydown",e=>{if(e.key==="Enter")document.getElementById("status").textContent="Submitted:"+e.target.value});document.getElementById("theme").addEventListener("change",e=>{document.getElementById("status").textContent="Theme:"+e.target.value});</script>',
        ].join(""),
      );
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${server.address().port}/`;
    window = new BrowserWindow({
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    await window.loadURL(url);
    const controller = attachEmbeddedBrowser(window, new URL(url).origin);
    const command = (request) =>
      handlers.get("grimoire:browser-command")(
        {
          sender: window.webContents,
          senderFrame: window.webContents.mainFrame,
        },
        request,
      );
    const a = { workspace: "/test", threadId: "a" };
    const b = { workspace: "/test", threadId: "b" };
    const run = (context, tool, args = {}) =>
      controller.execute({ ...context, tool, args });
    await command({ action: "bind", context: a });
    await run(a, "browser_navigate", { url });
    assert.equal((await command({ action: "state" })).agentTabId, "main");
    assert.equal(
      (await command({ action: "bind", context: b })).agentTabId,
      undefined,
    );
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.equal(
      (await command({ action: "bind", context: a })).agentTabId,
      undefined,
    );
    await command({ action: "bind", context: b });
    await run(b, "browser_navigate", { url });
    const snapshot = await run(a, "browser_snapshot");
    const name = snapshot.elements.find((e) => e.label === "Name");
    assert.ok(name);
    await run(a, "browser_type", {
      url,
      snapshotId: snapshot.snapshotId,
      ref: name.ref,
      label: name.label,
      text: "session-a-only",
    });
    const typed = await run(a, "browser_snapshot");
    assert.equal(
      typed.elements.find((e) => e.label === "Name").value,
      "session-a-only",
    );
    const save = typed.elements.find((e) => e.label === "Save");
    await run(a, "browser_click", {
      url,
      snapshotId: typed.snapshotId,
      ref: save.ref,
      label: save.label,
    });
    await run(b, "browser_navigate", { url });
    const other = await run(b, "browser_snapshot");
    assert.equal(other.elements.find((e) => e.label === "Name").value, "");
    await assert.rejects(
      run(b, "browser_type", {
        url,
        snapshotId: typed.snapshotId,
        ref: name.ref,
        label: name.label,
        text: "wrong-session",
      }),
    );
    await command({ action: "bind", context: a });
    const retained = await run(a, "browser_snapshot");
    assert.equal(
      retained.elements.find((e) => e.label === "Name").value,
      "session-a-only",
    );
    const saveEl = retained.elements.find((e) => e.label === "Save");
    assert.equal("href" in saveEl, false);
    assert.equal("type" in saveEl, false);
    assert.equal("value" in saveEl, false);
    assert.equal(
      "value" in retained.elements.find((e) => e.label === "Password"),
      false,
    );
    assert.equal(retained.viewport.canScrollDown, true);
    assert.equal(
      retained.elements.find((e) => e.label === "Overview").selected,
      true,
    );
    const themeEl = retained.elements.find((e) => e.label === "Theme");
    assert.equal(themeEl.options.length, 2);
    // Test browser_select
    const selected = await run(a, "browser_select", {
      url,
      snapshotId: retained.snapshotId,
      ref: themeEl.ref,
      label: themeEl.label,
      option: "Dark",
    });
    assert.equal(selected.value, "dark");
    const afterSelect = await run(a, "browser_snapshot");
    assert.ok(afterSelect.text.includes("Theme:dark"));
    // Test browser_hover
    const hoverTarget = afterSelect.elements.find(
      (e) => e.label === "Hover target",
    );
    await run(a, "browser_hover", {
      url,
      snapshotId: afterSelect.snapshotId,
      ref: hoverTarget.ref,
      label: hoverTarget.label,
    });
    const afterHover = await run(a, "browser_snapshot");
    assert.ok(afterHover.text.includes("Hovered"));
    // Test browser_press_key with target focus
    const nameAfterHover = afterHover.elements.find((e) => e.label === "Name");
    await run(a, "browser_press_key", {
      url,
      snapshotId: afterHover.snapshotId,
      ref: nameAfterHover.ref,
      label: nameAfterHover.label,
      key: "Enter",
    });
    const afterKey = await run(a, "browser_snapshot");
    assert.ok(afterKey.text.includes("Submitted:session-a-only"));
    // Test browser_wait for async text
    const asyncBtn = afterKey.elements.find((e) => e.label === "Load async");
    await run(a, "browser_click", {
      url,
      snapshotId: afterKey.snapshotId,
      ref: asyncBtn.ref,
      label: asyncBtn.label,
    });
    const waited = await run(a, "browser_wait", {
      text: "Async ready",
      timeoutMs: 3000,
    });
    assert.equal(waited.ok, true);
    assert.equal(waited.matched, true);
    // Test inner container scroll + page scroll
    const beforeScroll = await run(a, "browser_snapshot");
    const paneTop = beforeScroll.elements.find((e) => e.label === "Pane top");
    const paneScrolled = await run(a, "browser_scroll", {
      url,
      snapshotId: beforeScroll.snapshotId,
      ref: paneTop.ref,
      label: paneTop.label,
      to: "bottom",
    });
    assert.ok(paneScrolled.container.scrollTop > 0);
    const afterPaneScroll = await run(a, "browser_snapshot");
    assert.ok(afterPaneScroll.elements.some((e) => e.label === "Pane bottom"));
    const pageScrolled = await run(a, "browser_scroll", { to: "bottom" });
    assert.ok(pageScrolled.viewport.scrollY > 0);
    const bottomSnap = await run(a, "browser_snapshot");
    assert.ok(bottomSnap.elements.some((e) => e.label === "Bottom action"));
    await run(a, "browser_scroll", { to: "top" });
    // Test Phase 2: console, network (with redaction), snapshot diagnostics, and screenshots
    const preDiagSnap = await run(a, "browser_snapshot");
    const diagBtn = preDiagSnap.elements.find(
      (e) => e.label === "Trigger diagnostics",
    );
    await run(a, "browser_click", {
      url,
      snapshotId: preDiagSnap.snapshotId,
      ref: diagBtn.ref,
      label: diagBtn.label,
    });
    const waitDiag = await run(a, "browser_wait", {
      text: "Diag done",
      timeoutMs: 3000,
    });
    assert.equal(waitDiag.matched, true);
    const diagSnap = await run(a, "browser_snapshot");
    assert.ok(diagSnap.diagnostics.consoleErrorCount >= 1);
    assert.ok(diagSnap.diagnostics.consoleWarningCount >= 1);
    assert.ok(diagSnap.diagnostics.failedRequestCount >= 1);
    const consoleErrors = await run(a, "browser_console", { level: "error" });
    assert.ok(
      consoleErrors.entries.some((e) => e.message.includes("diag-error")),
    );
    const failedNetwork = await run(a, "browser_network", { onlyFailed: true });
    const apiFail = failedNetwork.entries.find((e) =>
      e.url.includes("/api/fail"),
    );
    assert.ok(apiFail);
    assert.equal(apiFail.status, 500);
    assert.ok(apiFail.url.includes("token=%5Bredacted%5D"));
    assert.ok(!apiFail.url.includes("supersecret"));
    const viewportShot = await run(a, "browser_screenshot", {});
    assert.equal(viewportShot.ok, true);
    assert.equal(viewportShot.mimeType, "image/jpeg");
    const viewportBytes = Buffer.from(viewportShot.imageData, "base64");
    assert.equal(viewportBytes[0], 0xff);
    assert.equal(viewportBytes[1], 0xd8);
    const fullShot = await run(a, "browser_screenshot", { fullPage: true });
    assert.equal(fullShot.ok, true);
    assert.ok(fullShot.height > viewportShot.height);
    // Test browser_page_action (navigate -> back -> forward -> reload)
    const topSnap = await run(a, "browser_snapshot");
    const nextLink = topSnap.elements.find((e) => e.label === "Go page 2");
    await run(a, "browser_click", {
      url,
      snapshotId: topSnap.snapshotId,
      ref: nextLink.ref,
      label: nextLink.label,
    });
    const waitPage2 = await run(a, "browser_wait", {
      urlContains: "/page2",
      text: "Second page",
      timeoutMs: 3000,
    });
    assert.equal(waitPage2.matched, true);
    // Navigating to a new page should reset previous page diagnostics.
    const page2Snap = await run(a, "browser_snapshot");
    assert.equal(page2Snap.diagnostics.consoleErrorCount, 0);
    assert.equal(page2Snap.diagnostics.failedRequestCount, 0);
    await run(a, "browser_page_action", { action: "back" });
    const waitBack = await run(a, "browser_wait", {
      text: "Hover target",
      timeoutMs: 3000,
    });
    assert.equal(waitBack.matched, true);
    await run(a, "browser_page_action", { action: "forward" });
    const waitForward = await run(a, "browser_wait", {
      urlContains: "/page2",
      text: "Second page",
      timeoutMs: 3000,
    });
    assert.equal(waitForward.matched, true);
    await run(a, "browser_page_action", { action: "reload" });
    const afterReload = await run(a, "browser_snapshot");
    assert.ok(afterReload.url.endsWith("/page2"));
    await run(a, "browser_navigate", { url });
    const aSession = session.fromPartition(`persist:${browserPartition(a)}`);
    const bSession = session.fromPartition(`persist:${browserPartition(b)}`);
    await aSession.cookies.set({ url, name: "login", value: "session-a" });
    await bSession.cookies.set({ url, name: "login", value: "session-b" });
    await (await aSession.fetch(`${url}cached-resource`)).text();
    await (await aSession.fetch(`${url}cached-resource`)).text();
    assert.equal(
      assetRequests,
      1,
      "The fixture should populate the HTTP cache",
    );
    const aView = window.contentView.children.find(
      (view) => view.webContents?.session === aSession,
    );
    assert.ok(aView);
    // Seed storage independently of background input-event timing.
    await aView.webContents.executeJavaScript(
      "localStorage.setItem('name', 'session-a-only')",
    );
    assert.equal(
      await aView.webContents.executeJavaScript("localStorage.getItem('name')"),
      "session-a-only",
      "Fixture storage should exist before cleanup",
    );
    await controller.clearCache();
    assert.equal(
      (await aSession.cookies.get({ name: "login" }))[0].value,
      "session-a",
    );
    assert.equal(
      (await bSession.cookies.get({ name: "login" }))[0].value,
      "session-b",
    );
    await run(a, "browser_navigate", { url });
    assert.equal(
      (await run(a, "browser_snapshot")).elements.find(
        (e) => e.label === "Name",
      ).value,
      "session-a-only",
    );
    await (await aSession.fetch(`${url}cached-resource`)).text();
    assert.equal(
      assetRequests,
      2,
      "Clear cache should evict the HTTP response",
    );

    // A certificate mode change must not leave the old session's cookies behind on deletion.
    await command({ action: "settings", ignoreCertificateErrors: true });
    const aUnverified = session.fromPartition(
      `persist:${browserPartition(a)}-unverified`,
    );
    const bUnverified = session.fromPartition(
      `persist:${browserPartition(b)}-unverified`,
    );
    await aUnverified.cookies.set({
      url,
      name: "login",
      value: "a-unverified",
    });
    await bUnverified.cookies.set({
      url,
      name: "login",
      value: "b-unverified",
    });
    await command({ action: "bind", context: b });
    await controller.clearData(a);
    assert.deepEqual(await aSession.cookies.get({}), []);
    assert.deepEqual(await aUnverified.cookies.get({}), []);
    assert.equal(
      (await bSession.cookies.get({ name: "login" }))[0].value,
      "session-b",
    );
    assert.equal(
      (await bUnverified.cookies.get({ name: "login" }))[0].value,
      "b-unverified",
    );
    await assert.rejects(command({ action: "bind", context: a }), /deleted/);
    const probe = new BrowserWindow({
      show: false,
      webPreferences: { session: aSession },
    });
    await probe.loadURL(url);
    assert.equal(
      await probe.webContents.executeJavaScript("localStorage.getItem('name')"),
      null,
    );
    probe.destroy();

    // Reopening the persisted ownership index must still find inactive partitions.
    const reopened = createBrowserData({ session, dataPath: data });
    await reopened.clear(b);
    assert.deepEqual(await bSession.cookies.get({}), []);
    assert.deepEqual(await bUnverified.cookies.get({}), []);
    clearTimeout(timeout);
    console.log(
      "PASS: browser isolation, cache eviction with cookies and local storage retained, per-chat data cleanup, certificate variants, and persisted ownership",
    );
    window.close();
    server.close();
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    window?.close();
    server?.close();
    app.exit(1);
  });
