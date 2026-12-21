const { randomBytes } = require("node:crypto");

/** Per-launch credential shared only between the Electron main process and its Agent utility process. */
function createAgentToken() {
  return randomBytes(32).toString("hex");
}

/** Only the main window's same-origin /api/* requests receive the launch token. */
function shouldInjectAgentToken(
  target,
  webContentsId,
  windowWebContentsId,
  appOrigin,
) {
  if (
    !Number.isInteger(windowWebContentsId) ||
    webContentsId !== windowWebContentsId
  )
    return false;
  try {
    const parsed = new URL(target);
    return parsed.origin === appOrigin && parsed.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

function injectAgentAuthHeader(
  details,
  { token, windowWebContentsId, appOrigin },
) {
  const requestHeaders = { ...details.requestHeaders };
  if (
    token &&
    shouldInjectAgentToken(
      details.url,
      details.webContentsId,
      windowWebContentsId,
      appOrigin,
    )
  )
    requestHeaders["X-Grimoire-Token"] = token;
  return { requestHeaders };
}

module.exports = {
  createAgentToken,
  shouldInjectAgentToken,
  injectAgentAuthHeader,
};
