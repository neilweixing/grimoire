import "./plugin-environment.js";
import { takeAgentToken } from "./auth-token.js";
import { browserDataContextSchema } from "@grimoire/core";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { UserPreferencesStore } from "./preferences/user-preferences.js";
import { createApp } from "./app.js";
import { SettingsStore } from "./providers/settings.js";
import { NativeSandboxExecutor } from "./execution/sandbox.js";
import { createShellEnvironment } from "./execution/shell-environment.js";
import type { BrowserRequest } from "@grimoire/core";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
  UtilityRpcClient,
  type UtilityParentPort,
} from "./shared/utility-rpc.js";

type ParentPort = {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: any }) => void): void;
};
const rawParent = (process as NodeJS.Process & { parentPort?: ParentPort })
  .parentPort;
if (!rawParent)
  throw new Error("The desktop Agent requires an Electron utility process.");
const parent = rawParent as unknown as UtilityParentPort;
// Read the per-launch credential once and remove it before any child process
// (plugin installers, sandboxed shells, MCP servers) can inherit the environment.
const authToken = takeAgentToken();
const dataDir = process.env.GRIMOIRE_DESKTOP_DATA!;
const webDir = process.env.GRIMOIRE_DESKTOP_WEB!;
const development = process.env.GRIMOIRE_DESKTOP_DEV === "1";
if (!dataDir || (!development && !webDir))
  throw new Error("Desktop resource paths are missing.");
const configDir =
  process.env.GRIMOIRE_DESKTOP_CONFIG || join(dataDir, "config");
const preferences = new UserPreferencesStore(
  join(configDir, "preferences.json"),
);
preferences.get();
const rpc = new UtilityRpcClient(parent);
const secretCipher = {
  available: async () =>
    Boolean(
      await rpc.request<boolean>(
        "secrets",
        { type: "secrets-available" },
        { timeoutMs: 15_000 },
      ),
    ),
  encrypt: async (plain: string) =>
    rpc.request<string>(
      "secrets",
      { type: "secrets-encrypt", plain },
      { timeoutMs: 5_000 },
    ),
  decrypt: async (ciphertext: string) =>
    rpc.request<string>(
      "secrets",
      { type: "secrets-decrypt", ciphertext },
      { timeoutMs: 5_000 },
    ),
};
const settings = new SettingsStore(join(configDir, "providers.json"));
await settings
  .initializeSecrets(secretCipher, { timeoutMs: 15_000 })
  .catch((error) => {
    // Encryption is best-effort: a locked or unavailable keychain must never
    // block startup or overwrite credential files.
    console.warn(
      "Credential encryption is unavailable; keeping plaintext until the keychain can be opened:",
      String(error),
    );
  });
const app = createApp(settings, {
  authToken,
  dataDir,
  integrationDir: getAgentDir(),
  systemSkillRoot: join(dataDir, "skills", ".system"),
  preferences,
  onPreferencesChange: (value) =>
    rpc.request<void>(
      "preferences-change",
      { type: "preferences-change", preferences: value },
      { timeoutMs: 15_000 },
    ),
  allowFullAccess: true,
  fullAccessEnvironment: createShellEnvironment({
    onFailure: () =>
      console.warn(
        "Shell environment unavailable; using the inherited desktop environment.",
      ),
  }),
  clearBrowserData: async (context) => {
    const input = browserDataContextSchema.parse(context);
    await rpc.request<void>(
      "browser-data-clear",
      { type: "browser-data-clear", context: input },
      { timeoutMs: 60_000 },
    );
  },
  browser: async (request: BrowserRequest, signal) =>
    rpc.request<unknown>(
      "browser-request",
      { type: "browser-request", request },
      { timeoutMs: 30_000, signal },
    ),
  selectFolder: async (initialPath, locale, signal) =>
    rpc.request<string | null>(
      "select-folder",
      {
        type: "select-folder",
        ...(initialPath !== undefined ? { initialPath } : {}),
        ...(locale !== undefined ? { locale } : {}),
      },
      { timeoutMs: 0, signal },
    ),
  selectFolders: async (initialPath, locale, signal) =>
    rpc.request<string[]>(
      "select-folders",
      {
        type: "select-folder",
        multiple: true,
        ...(initialPath !== undefined ? { initialPath } : {}),
        ...(locale !== undefined ? { locale } : {}),
      },
      { timeoutMs: 0, signal },
    ),
});
if (!development) {
  const indexTemplate = readFileSync(join(webDir, "index.html"), "utf8");
  const renderIndex = () => {
    const value = preferences.get();
    return indexTemplate
      .replace(
        '<html lang="zh-CN">',
        `<html lang="${value.language === "zh" ? "zh-CN" : "en"}" data-theme="${value.appearance}">`,
      )
      .replace(
        'content="#fcfaf7"',
        `content="${value.appearance === "dark" ? "#282c34" : "#fcfaf7"}"`,
      )
      .replace(
        "</head>",
        `<script id="grimoire-preferences" type="application/json">${JSON.stringify(value)}</script></head>`,
      );
  };
  app.get("/", (c) => c.html(renderIndex()));
  app.get("/index.html", (c) => c.html(renderIndex()));
  app.use("/*", serveStatic({ root: webDir }));
  app.get("*", (c) => {
    if (c.req.path.startsWith("/api/")) return c.notFound();
    return c.html(renderIndex());
  });
}
const server = serve(
  {
    fetch: app.fetch,
    hostname: "127.0.0.1",
    port: development ? Number(process.env.GRIMOIRE_DESKTOP_AGENT_PORT) : 0,
  },
  (info) => {
    parent.postMessage({ type: "ready", url: `http://127.0.0.1:${info.port}` });
  },
);
rpc.subscribe(async (data) => {
  if (data.type === "shutdown") {
    await app.dispose();
    if ("closeAllConnections" in server) server.closeAllConnections();
    server.close(() => process.exit(0));
    return;
  }
  if (
    data.type === "preferences-result" ||
    data.type === "browser-result" ||
    data.type === "folder-result"
  )
    return;
  if (data.type === "smoke-sandbox") {
    const message = data;
    try {
      const executor = new NativeSandboxExecutor(
        message.path,
        process.platform === "win32",
      );
      let output = "";
      const result = await executor.exec(
        process.platform === "win32"
          ? 'Write-Output "grimoire-sandbox-ok"'
          : "printf grimoire-sandbox-ok",
        message.path,
        {
          onData: (chunk) => {
            output += chunk.toString();
          },
        },
      );
      parent.postMessage({
        type: "sandbox-result",
        executor: executor.kind,
        exitCode: result.exitCode,
        output,
      });
    } catch (error) {
      parent.postMessage({ type: "sandbox-result", error: String(error) });
    }
  }
});
