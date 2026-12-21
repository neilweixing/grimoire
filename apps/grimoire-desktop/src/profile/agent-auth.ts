export function createAgentToken(): string {
  const { randomBytes } =
    require("node:crypto") as typeof import("node:crypto");
  return randomBytes(32).toString("hex");
}

export function shouldInjectAgentToken(
  target: string,
  webContentsId: number,
  windowWebContentsId: number,
  appOrigin: string,
): boolean {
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

export function injectAgentAuthHeader(
  details: {
    url: string;
    webContentsId: number;
    requestHeaders: Record<string, string>;
  },
  options: {
    token?: string;
    windowWebContentsId: number;
    appOrigin: string;
  },
): { requestHeaders: Record<string, string> } {
  const requestHeaders = { ...details.requestHeaders };
  if (
    options.token &&
    shouldInjectAgentToken(
      details.url,
      details.webContentsId,
      options.windowWebContentsId,
      options.appOrigin,
    )
  )
    requestHeaders["X-Grimoire-Token"] = options.token;
  return { requestHeaders };
}

module.exports = {
  createAgentToken,
  shouldInjectAgentToken,
  injectAgentAuthHeader,
};
