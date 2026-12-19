function attachAppBridge(
  ipcMain,
  app,
  getWindow,
  getOrigin,
  { clearCache, openExternal } = {},
) {
  function validate(event) {
    const window = getWindow();
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      new URL(event.senderFrame.url).origin !== getOrigin()
    )
      throw new Error(
        "Application controls are restricted to the main application.",
      );
  }
  ipcMain.handle("grimoire:auth-open-url", async (event, value) => {
    validate(event);
    if (typeof value !== "string" || value.length > 16384)
      throw new Error("Invalid login URL.");
    const url = new URL(value);
    if (
      url.origin !== "https://auth.openai.com" ||
      url.username ||
      url.password ||
      !["/oauth/authorize", "/codex/device"].includes(url.pathname)
    )
      throw new Error("Invalid login URL.");
    if (!openExternal) throw new Error("Browser opening is unavailable.");
    await openExternal(url.href);
  });
  ipcMain.handle("grimoire:open-web-url", async (event, value) => {
    validate(event);
    if (typeof value !== "string" || value.length > 16384)
      throw new Error("Invalid web URL.");
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error("Invalid web URL.");
    await openExternal(url.href);
  });
  ipcMain.handle("grimoire:app-clear-cache", async (event) => {
    validate(event);
    if (!clearCache) throw new Error("Cache cleanup is unavailable.");
    await clearCache();
  });
  ipcMain.handle("grimoire:app-quit", (event) => {
    validate(event);
    // Use normal shutdown so Pi cleanup and deferred update installation still run.
    app.quit();
  });
}

function minimizeOnClose(window, isQuitting) {
  window.on("close", (event) => {
    if (isQuitting()) return;
    event.preventDefault();
    window.minimize();
  });
}
module.exports = { attachAppBridge, minimizeOnClose };
