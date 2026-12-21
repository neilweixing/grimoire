import { Hono } from "hono";
import { timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { UserPreferencesStore } from "./preferences/user-preferences.js";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import {
  chatRequestSchema,
  configuredModelIds,
  MAX_ATTACHMENT_BYTES,
  providerInputSchema,
  modelSelectionSchema,
  type AgentStreamEvent,
  type ProviderInput,
  type UserPreferences,
} from "@grimoire/core";
import {
  createGrimoireAgent,
  modelContextWindow,
  modelThinkingLevels,
  toPiMessages,
} from "./providers/agent.js";
import {
  knownModel,
  providerCatalog,
  describeModel,
  selectProviderModel,
} from "./providers/provider-catalog.js";
import { providerAuthRoutes } from "./providers/provider-auth.js";
import { SettingsStore } from "./providers/settings.js";
import { errorMessage } from "./shared/errors.js";
import { RunMetricsCollector } from "./sessions/metrics.js";
import { probeModel, testModelConnection } from "./providers/model-probe.js";
import { listProviderModels } from "./providers/models.js";
import { type PiServiceOptions } from "./sessions/pi-service.js";
import { WorkspaceRegistry } from "./workspaces/workspaces.js";
import { PolicyError } from "./execution/policy-error.js";
import { z } from "zod";
import { piRoutes } from "./sessions/pi-routes.js";
import { nativeFolderPicker } from "./workspaces/native-folder-picker.js";
import {
  builtinPluginChangeSchema,
  builtinPluginInstallSchema,
  workspaceGitDiffScopeSchema,
} from "@grimoire/core";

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
  const probes = new Set<string>();
  // Reuse a stored secret only for the same connection. Editing an endpoint
  // must never send an existing secret to a new host implicitly.
  const savedConnection = (id: unknown, input: ProviderInput) => {
    const previous = typeof id === "string" ? settings.get(id) : undefined;
    const sameConnection =
      previous &&
      previous.kind === input.kind &&
      previous.nativeProvider === input.nativeProvider &&
      (previous.baseUrl || "") === (input.baseUrl || "");
    return sameConnection ? previous.apiKey : undefined;
  };
  const probeKey = (input: ProviderInput) =>
    `${input.kind}:${input.nativeProvider}:${input.baseUrl}:${input.model}`;
  const rejectMissingBaseUrl = (input: ProviderInput) =>
    input.kind !== "native" && !input.baseUrl;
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
    if (!authToken || c.req.path === "/api/health") {
      await next();
      return;
    }
    if (!tokenMatches(authToken, c.req.header("x-grimoire-token")))
      return c.json({ error: "Unauthorized." }, 401);
    await next();
  });
  app.onError((error, c) => {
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
  app.get("/api/preferences", (c) => c.json(preferences.get()));
  app.put("/api/preferences", async (c) => {
    const next = preferences.update(await c.req.json());
    await options.onPreferencesChange?.(next);
    return c.json(next);
  });
  app.route(
    "/api/pi",
    piRoutes((id) => workspaces().service(id), {
      listThreads: (id, input) => workspaces().listThreads(id, input),
      workspacePath: (id) => workspaces().workspacePath(id),
    }),
  );
  app.get("/api/pi/catalog", async (c) =>
    c.json(await workspaces().catalogSnapshot()),
  );
  app.get("/api/pi/catalog/events", async (c) => {
    const hub = workspaces().hub;
    await hub.flush();
    return streamSSE(c, async (stream) => {
      let end!: () => void;
      const closed = new Promise<void>((resolve) => {
        end = resolve;
      });
      let writes = Promise.resolve();
      const unsubscribe = hub.subscribe((event) => {
        writes = writes
          .then(async () => {
            if (!stream.aborted)
              await stream.writeSSE({ data: JSON.stringify(event) });
          })
          .catch(() => end());
      });
      stream.onAbort(end);
      const heartbeat = setInterval(() => {
        writes = writes
          .then(async () => {
            if (!stream.aborted) await stream.write(": ping\n\n");
          })
          .catch(() => end());
      }, 15_000);
      try {
        await closed;
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
  });
  app.get("/api/integrations", async (c) =>
    c.json(await workspaces().integrationSnapshot()),
  );
  app.put("/api/integrations", async (c) => {
    const input = await c.req.json();
    return c.json(
      await workspaces().changeIntegrations(() =>
        workspaces().integrations.save(input),
      ),
    );
  });
  app.post("/api/integrations/reload", async (c) =>
    c.json(await workspaces().changeIntegrations(() => {})),
  );
  app.post("/api/plugins/install", async (c) => {
    const { id } = builtinPluginInstallSchema.parse(await c.req.json());
    return c.json(
      await workspaces().changeIntegrations(
        () => workspaces().integrations.plugins.install(id),
        true,
      ),
    );
  });
  app.put("/api/plugins", async (c) => {
    const { id, enabled } = builtinPluginChangeSchema.parse(await c.req.json());
    return c.json(
      await workspaces().changeIntegrations(() =>
        workspaces().integrations.plugins.set(id, enabled),
      ),
    );
  });
  app.get("/api/pi/workspaces", (c) => c.json(workspaces().list()));
  app.get("/api/pi/workspaces/:id/git", async (c) =>
    c.json(await workspaces().git(c.req.param("id"))),
  );
  app.get("/api/pi/workspaces/:id/git/status", async (c) =>
    c.json(await workspaces().gitStatus(c.req.param("id"))),
  );
  app.get("/api/pi/workspaces/:id/git/diff", async (c) => {
    const { path, scope } = z
      .object({
        path: z.string().min(1).max(4096),
        scope: workspaceGitDiffScopeSchema.optional(),
      })
      .parse(c.req.query());
    return c.json(
      await workspaces().gitDiff(c.req.param("id"), path, scope ?? "all"),
    );
  });
  app.post("/api/pi/folders/select", async (c) => {
    const { initialPath } = z
      .object({ initialPath: z.string().max(4096).optional() })
      .strict()
      .parse(await c.req.json());
    return c.json({
      path: await (
        options.selectFolder ??
        nativeFolderPicker.select.bind(nativeFolderPicker)
      )(initialPath, c.req.header("accept-language"), c.req.raw.signal),
    });
  });
  app.patch("/api/pi/workspaces/:id", async (c) => {
    const { name } = z
      .object({ name: z.string().trim().min(1).max(80) })
      .strict()
      .parse(await c.req.json());
    return c.json(workspaces().rename(c.req.param("id"), name));
  });
  app.delete("/api/pi/workspaces/:id", async (c) => {
    await workspaces().remove(c.req.param("id"));
    return c.json({ id: c.req.param("id") });
  });
  app.post("/api/pi/workspaces", async (c) => {
    const { path, name } = z
      .object({
        path: z.string().trim().min(1).max(4096),
        name: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .parse(await c.req.json());
    return c.json(workspaces().add(path, name), 201);
  });
  app.get("/api/health", (c) =>
    c.json({ status: "ok", name: "grimoire-agent" }),
  );
  app.route("/api/provider-auth", providerAuthRoutes(settings.auth));
  app.get("/api/providers", (c) => c.json(publicSettings()));
  app.get("/api/providers/catalog", (c) => c.json(providerCatalog()));
  app.post("/api/providers/discover", async (c) => {
    const body = await c.req.json();
    const input = providerInputSchema.parse({
      ...body.provider,
      name: body.provider?.name || "Provider",
      model: body.provider?.model || "__discovery__",
    });
    const provider = {
      ...input,
      id: "preview",
      apiKey: input.apiKey || savedConnection(body.id, input),
      modelOverrides: undefined,
    };
    try {
      return c.json({ models: await listProviderModels(provider) });
    } catch {
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "modelListUnavailable",
          ),
        },
        502,
      );
    }
  });
  app.post("/api/providers/probe", async (c) => {
    const body = await c.req.json();
    const input = providerInputSchema.parse(body.provider);
    if (rejectMissingBaseUrl(input))
      return c.json({ error: "An API URL is required." }, 400);
    if (input.kind === "native" && !knownModel(input))
      return c.json({ error: "Unknown native model." }, 400);
    const key = probeKey(input);
    if (probes.has(key))
      return c.json(
        { error: "A test is already running for this model." },
        409,
      );
    probes.add(key);
    try {
      return c.json(
        await probeModel(
          {
            ...input,
            id: "probe",
            apiKey: input.apiKey || savedConnection(body.id, input),
          },
          c.req.raw.signal,
          await settings.auth.runtime(),
        ),
      );
    } finally {
      probes.delete(key);
    }
  });
  app.post("/api/providers/test", async (c) => {
    const body = await c.req.json();
    const input = providerInputSchema.parse({
      ...body.provider,
      name: body.provider?.name || "Provider",
    });
    if (rejectMissingBaseUrl(input))
      return c.json({ error: "An API URL is required." }, 400);
    if (input.kind === "native" && !knownModel(input))
      return c.json({ error: "Unknown native model." }, 400);
    const key = probeKey(input);
    if (probes.has(key))
      return c.json(
        { error: "A test is already running for this model." },
        409,
      );
    probes.add(key);
    try {
      return c.json(
        await testModelConnection(
          {
            ...input,
            id: "test",
            apiKey: input.apiKey || savedConnection(body.id, input),
          },
          c.req.raw.signal,
          await settings.auth.runtime(),
        ),
      );
    } finally {
      probes.delete(key);
    }
  });
  app.get("/api/providers/:id/models", async (c) => {
    const provider = settings.get(c.req.param("id"));
    if (!provider)
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingProvider",
          ),
        },
        404,
      );
    return c.json({
      models: configuredModelIds(provider).map((id) =>
        describeModel(selectProviderModel(provider, id)),
      ),
    });
  });
  app.put("/api/providers/selection", async (c) => {
    const parsed = modelSelectionSchema.safeParse(await c.req.json());
    if (!parsed.success)
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "invalidProvider",
          ),
        },
        400,
      );
    if (
      parsed.data.providerId !== "demo" &&
      !settings.has(parsed.data.providerId)
    )
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingProvider",
          ),
        },
        404,
      );
    const selected = settings.get(parsed.data.providerId);
    if (selected && !configuredModelIds(selected).includes(parsed.data.model))
      return c.json(
        { error: "Model is not configured for this provider." },
        400,
      );
    settings.selectModel(parsed.data.providerId, parsed.data.model);
    return c.json(publicSettings());
  });
  app.post("/api/providers", async (c) => {
    const parsed = providerInputSchema.safeParse(await c.req.json());
    if (
      !parsed.success ||
      (parsed.data.kind === "native" &&
        configuredModelIds(parsed.data).some(
          (id) => !knownModel(selectProviderModel(parsed.data, id)),
        ))
    )
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "invalidProvider",
          ),
        },
        400,
      );
    settings.save(parsed.data);
    return c.json(publicSettings(), 201);
  });
  app.put("/api/providers/active", async (c) => {
    const body = await c.req.json();
    if (
      typeof body?.id !== "string" ||
      (body.id !== "demo" && !settings.has(body.id))
    ) {
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingProvider",
          ),
        },
        404,
      );
    }
    settings.activate(body.id);
    return c.json(publicSettings());
  });
  app.put("/api/providers/:id", async (c) => {
    const id = c.req.param("id");
    if (!settings.has(id))
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingProvider",
          ),
        },
        404,
      );
    const parsed = providerInputSchema.safeParse(await c.req.json());
    if (
      !parsed.success ||
      (parsed.data.kind === "native" &&
        configuredModelIds(parsed.data).some(
          (id) => !knownModel(selectProviderModel(parsed.data, id)),
        ))
    )
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "invalidProvider",
          ),
        },
        400,
      );
    settings.save(parsed.data, id);
    return c.json(publicSettings());
  });
  app.delete("/api/providers/:id", (c) => {
    if (!settings.has(c.req.param("id")))
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingProvider",
          ),
        },
        404,
      );
    settings.remove(c.req.param("id"));
    return c.json(publicSettings());
  });

  app.post("/api/chat", async (c) => {
    const parsed = chatRequestSchema.safeParse(await c.req.json());
    if (!parsed.success)
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "invalidMessages",
          ),
        },
        400,
      );
    let agent;
    const provider = settings.active();
    const metrics = new RunMetricsCollector(
      provider?.model ?? "grimoire-demo",
      provider?.id ?? "demo",
      modelContextWindow(provider),
    );
    try {
      agent = createGrimoireAgent(
        provider,
        c.req.header("accept-language")?.startsWith("en") ? "en" : "zh",
        parsed.data.thinkingLevel,
        (event) => metrics.observeProviderEvent(event),
        await settings.auth.runtime(),
      );
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : errorMessage(
                  c.req.header("accept-language"),
                  "invalidProvider",
                ),
        },
        400,
      );
    }
    const history = toPiMessages(parsed.data.messages, agent.state.model);
    const prompt = history.pop();
    if (!prompt || prompt.role !== "user")
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingMessage",
          ),
        },
        400,
      );
    agent.state.messages = [...agent.state.messages, ...history];
    return streamSSE(c, async (stream) => {
      const emit = (event: AgentStreamEvent) =>
        stream.writeSSE({ data: JSON.stringify(event) });
      const timeout = setTimeout(() => agent.abort(), 120_000);
      stream.onAbort(() => agent.abort());
      const unsubscribe = agent.subscribe(async (event) => {
        if (stream.aborted) return;
        if (metrics.observe(event))
          await emit({ type: "metrics", metrics: metrics.snapshot() });
        if (
          event.type === "message_update" &&
          event.assistantMessageEvent.type === "text_delta"
        ) {
          await emit({
            type: "text-delta",
            delta: event.assistantMessageEvent.delta,
          });
        } else if (event.type === "tool_execution_start") {
          await emit({
            type: "tool-start",
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            args: event.args,
          });
        } else if (event.type === "tool_execution_end") {
          await emit({
            type: "tool-result",
            toolCallId: event.toolCallId,
            result: event.result.details ?? event.result.content,
            isError: event.isError,
          });
        } else if (
          event.type === "message_end" &&
          event.message.role === "assistant"
        ) {
          if (
            event.message.stopReason === "error" ||
            event.message.stopReason === "aborted"
          ) {
            await emit({
              type: "error",
              message:
                event.message.errorMessage ||
                errorMessage(c.req.header("accept-language"), "aborted"),
            });
          }
        }
      });
      try {
        await agent.prompt(prompt);
        if (!stream.aborted)
          await emit({ type: "metrics", metrics: metrics.snapshot() });
        if (!stream.aborted) await emit({ type: "done" });
      } catch (error) {
        if (!stream.aborted)
          await emit({
            type: "error",
            message:
              error instanceof Error
                ? error.message
                : errorMessage(c.req.header("accept-language"), "agentFailed"),
          });
      } finally {
        clearTimeout(timeout);
        unsubscribe();
        agent.abort();
      }
    });
  });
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
      await settings.auth.dispose();
    },
  });
}
