import { Hono, type Context } from "hono";
import {
  configuredModelIds,
  modelSelectionSchema,
  providerInputSchema,
  type ProviderInput,
} from "@grimoire/core";
import {
  knownModel,
  providerCatalog,
  describeModel,
  selectProviderModel,
} from "../providers/provider-catalog.js";
import { providerAuthRoutes } from "../providers/provider-auth.js";
import { probeModel, testModelConnection } from "../providers/model-probe.js";
import { listProviderModels } from "../providers/models.js";
import { errorMessage } from "../shared/errors.js";
import type { AppContext } from "./shared.js";

export function providerRoutes(ctx: AppContext) {
  const { settings, publicSettings } = ctx;
  const app = new Hono();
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
  const invalidProvider = (c: Context) =>
    c.json(
      {
        error: errorMessage(c.req.header("accept-language"), "invalidProvider"),
      },
      400,
    );
  const missingProvider = (c: Context) =>
    c.json(
      {
        error: errorMessage(c.req.header("accept-language"), "missingProvider"),
      },
      404,
    );

  app.route("/api/provider-auth", providerAuthRoutes(settings.auth));
  app.get("/api/providers", (c) => c.json(publicSettings()));
  app.get("/api/providers/catalog", (c) => c.json(providerCatalog()));
  app.post("/api/providers/discover", async (c) => {
    await settings.refreshCredentials().catch(() => false);
    const body = await c.req.json();
    const input = providerInputSchema.parse({
      ...body.provider,
      name: body.provider?.name || "Provider",
      model: body.provider?.model || "__discovery__",
    });
    if (
      typeof body.id === "string" &&
      settings.credentialsLocked(body.id) &&
      !input.apiKey
    )
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "credentialsLocked",
          ),
        },
        423,
      );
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
    await settings.refreshCredentials().catch(() => false);
    const body = await c.req.json();
    if (
      typeof body.id === "string" &&
      settings.credentialsLocked(body.id) &&
      !body.provider?.apiKey
    )
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "credentialsLocked",
          ),
        },
        423,
      );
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
    await settings.refreshCredentials().catch(() => false);
    const body = await c.req.json();
    if (
      typeof body.id === "string" &&
      settings.credentialsLocked(body.id) &&
      !body.provider?.apiKey
    )
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "credentialsLocked",
          ),
        },
        423,
      );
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
    await settings.refreshCredentials().catch(() => false);
    if (settings.credentialsLocked(c.req.param("id")))
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "credentialsLocked",
          ),
        },
        423,
      );
    const provider = settings.get(c.req.param("id"));
    if (!provider) return missingProvider(c);
    return c.json({
      models: configuredModelIds(provider).map((id) =>
        describeModel(selectProviderModel(provider, id)),
      ),
    });
  });
  app.put("/api/providers/selection", async (c) => {
    const parsed = modelSelectionSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidProvider(c);
    if (
      parsed.data.providerId !== "demo" &&
      !settings.has(parsed.data.providerId)
    )
      return missingProvider(c);
    const selected = settings.get(parsed.data.providerId);
    if (selected && !configuredModelIds(selected).includes(parsed.data.model))
      return c.json(
        { error: "Model is not configured for this provider." },
        400,
      );
    settings.selectModel(parsed.data.providerId, parsed.data.model);
    await settings.flush();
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
      return invalidProvider(c);
    await settings.saveWithSecrets(parsed.data);
    return c.json(publicSettings(), 201);
  });
  app.put("/api/providers/active", async (c) => {
    const body = await c.req.json();
    if (
      typeof body?.id !== "string" ||
      (body.id !== "demo" && !settings.has(body.id))
    )
      return missingProvider(c);
    settings.activate(body.id);
    await settings.flush();
    return c.json(publicSettings());
  });
  app.put("/api/providers/:id", async (c) => {
    const id = c.req.param("id");
    if (!settings.has(id)) return missingProvider(c);
    const parsed = providerInputSchema.safeParse(await c.req.json());
    if (
      !parsed.success ||
      (parsed.data.kind === "native" &&
        configuredModelIds(parsed.data).some(
          (id) => !knownModel(selectProviderModel(parsed.data, id)),
        ))
    )
      return invalidProvider(c);
    await settings.saveWithSecrets(parsed.data, id);
    return c.json(publicSettings());
  });
  app.delete("/api/providers/:id", async (c) => {
    if (!settings.has(c.req.param("id"))) return missingProvider(c);
    settings.remove(c.req.param("id"));
    await settings.flush();
    return c.json(publicSettings());
  });
  return app;
}
