import { Hono } from "hono";
import { timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { MAX_ATTACHMENT_BYTES, type UserPreferences } from "@grimoire/core";
import { UserPreferencesStore } from "./preferences/user-preferences.js";
import { modelThinkingLevels } from "./providers/agent.js";
import { SettingsStore } from "./providers/settings.js";
import { errorMessage } from "./shared/errors.js";
import { type PiServiceOptions } from "./sessions/pi-service.js";
import { WorkspaceRegistry } from "./workspaces/workspaces.js";
import { PolicyError } from "./execution/policy-error.js";
import { CredentialsLockedError } from "./providers/secret-store.js";
import { nativeFolderPicker } from "./workspaces/native-folder-picker.js";
import { providerRoutes } from "./routes/providers.js";
import { workspaceRoutes } from "./routes/workspaces.js";
import { integrationRoutes } from "./routes/integrations.js";
import { preferenceRoutes } from "./routes/preferences.js";
import { catalogRoutes } from "./routes/catalog.js";
import { legacyChatRoutes } from "./routes/legacy-chat.js";
import type { AppContext } from "./routes/shared.js";

const tokenMatches = (expected: string, received: string | undefined) => {
  if (!received) return false;
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return (
    expectedBytes.length === receivedBytes.length &&
    timingSafeEqual(expectedBytes, receivedBytes)
  );
};

export function createApp(
  settings = new SettingsStore(),
  options: PiServiceOptions & {
    selectFolder?: typeof nativeFolderPicker.select;
    selectFolders?: typeof nativeFolderPicker.selectMultiple;
    preferences?: UserPreferencesStore;
    onPreferencesChange?: (preferences: UserPreferences) => Promise<void>;
    authToken?: string;
    allowedOrigins?: string[];
  } = {},
) {
  const authToken = options.authToken || undefined;
  const configuredOrigins = (
    options.allowedOrigins ??
    process.env.GRIMOIRE_ALLOWED_ORIGINS?.split(",").map((value) =>
      value.trim(),
    )
  )?.filter(Boolean);
  const app = new Hono();
  const preferences =
    options.preferences ??
    new UserPreferencesStore(
      options.dataDir ? join(options.dataDir, "preferences.json") : undefined,
    );
  let registry: WorkspaceRegistry | undefined;
  const workspaces = () =>
    (registry ??= new WorkspaceRegistry(settings, {
      ...options,
      defaultPermissionMode: () => preferences.get().defaultPermissionMode,
    }));
  const publicSettings = () => {
    registry?.syncProviders();
    return {
      ...settings.publicSettings(),
      thinkingLevels: modelThinkingLevels(settings.active()),
    };
  };
  const context: AppContext = {
    settings,
    preferences,
    workspaces,
    publicSettings,
  };
  app.use("/api/*", (c, next) =>
    bodyLimit({
      maxSize:
        c.req.path === "/api/pi/attachments"
          ? MAX_ATTACHMENT_BYTES + 64 * 1024
          : 2 * 1024 * 1024,
      onError: (context) =>
        context.json({ error: "Request body is too large." }, 413),
    })(c, next),
  );
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.use("/api/*", async (c, next) => {
    const origin = c.req.header("origin");
    const hostname = new URL(c.req.url).hostname;
    if (
      hostname !== "localhost" &&
      hostname !== "127.0.0.1" &&
      hostname !== "[::1]"
    )
      return c.json(
        {
          error: errorMessage(c.req.header("accept-language"), "invalidOrigin"),
        },
        403,
      );
    const allowed = new Set([
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      new URL(c.req.url).origin,
      ...(configuredOrigins ?? []),
    ]);
    if (origin && !allowed.has(origin))
      return c.json(
        {
          error: errorMessage(c.req.header("accept-language"), "invalidOrigin"),
        },
        403,
      );
    await next();
  });
  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health") {
      await next();
      return;
    }
    if (authToken && !tokenMatches(authToken, c.req.header("x-grimoire-token")))
      return c.json({ error: "Unauthorized." }, 401);
    // Never block unrelated API requests on the system keychain; credential
    // endpoints await refresh themselves and locked state retries in background.
    settings.requestCredentialRefresh();
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof CredentialsLockedError)
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "credentialsLocked",
          ),
        },
        423,
      );
    if (error instanceof PolicyError)
      return c.json({ error: error.message }, 403);
    if (error instanceof z.ZodError)
      return c.json({ error: "Invalid request." }, 400);
    if (error instanceof SyntaxError)
      return c.json(
        { error: errorMessage(c.req.header("accept-language"), "invalidJson") },
        400,
      );
    console.error("Grimoire request failed:", error.message);
    return c.json(
      { error: errorMessage(c.req.header("accept-language"), "serviceError") },
      500,
    );
  });
  app.route(
    "/",
    preferenceRoutes(context, {
      onPreferencesChange: options.onPreferencesChange,
    }),
  );
  app.route("/", catalogRoutes(context));
  app.route("/", integrationRoutes(context));
  app.route(
    "/",
    workspaceRoutes(context, {
      selectFolder: options.selectFolder,
      selectFolders: options.selectFolders,
    }),
  );
  app.route("/", providerRoutes(context));
  app.route("/", legacyChatRoutes(context));
  return Object.assign(app, {
    metrics: async () =>
      registry
        ? await registry.metrics()
        : {
            registeredWorkspaces: 0,
            initializedServices: 0,
            loadedWorkspacesCount: 0,
            openWorkspaces: 0,
            totalLiveThreadHosts: 0,
            totalSubscribedHosts: 0,
            evictedHostsTotal: 0,
          },
    dispose: async () => {
      await registry?.dispose();
      await settings.flush().catch(() => undefined);
      settings.dispose();
      await settings.auth.dispose();
    },
  });
}
