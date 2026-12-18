import { modelDisplayName } from "../packages/grimoire-core/src/providers";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../apps/grimoire-agent/src/app";
import { providerRuntime } from "../apps/grimoire-agent/src/providers/agent";
import { testModelConnection } from "../apps/grimoire-agent/src/providers/model-probe";
import { ProviderAuthService } from "../apps/grimoire-agent/src/providers/provider-auth";
import { nativeProvider } from "../apps/grimoire-agent/src/providers/provider-catalog";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-display-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const provider = {
  id: "gateway",
  name: "Gateway",
  kind: "openai-compatible" as const,
  model: "model-a",
  models: ["model-a", "model-b"],
  baseUrl: "https://gateway.example/v1",
  apiKey: "fixture-secret",
};

it("keeps display names separate from model ids and cleans stale entries", () => {
  const path = join(directory, "providers.json");
  const settings = new SettingsStore(path);
  settings.save(
    {
      ...provider,
      modelNames: {
        "model-a": "Fast model",
        stale: "Gone",
        "model-b": "model-b",
      },
    },
    provider.id,
  );
  expect(settings.get(provider.id)?.modelNames).toEqual({
    "model-a": "Fast model",
  });
  expect(providerRuntime(settings.get(provider.id)!).model).toMatchObject({
    id: "model-a",
    name: "Fast model",
  });
  const restored = new SettingsStore(path);
  expect(restored.get(provider.id)?.modelNames).toEqual({
    "model-a": "Fast model",
  });
  expect(restored.get(provider.id)?.model).toBe("model-a");
  settings.remove(provider.id);
  expect(settings.publicSettings().providers).toEqual([]);
});

it("removes display names for models that are no longer configured", () => {
  const settings = new SettingsStore(join(directory, "providers.json"));
  settings.save(
    { ...provider, modelNames: { "model-a": "Alpha", "model-b": "Beta" } },
    provider.id,
  );
  settings.save(
    { ...provider, models: ["model-a"], modelNames: { "model-a": "Alpha" } },
    provider.id,
  );
  expect(settings.get(provider.id)?.modelNames).toEqual({ "model-a": "Alpha" });
});

it("rejects display names that are empty or too long at the API boundary", async () => {
  const app = createApp(new SettingsStore(join(directory, "providers.json")));
  for (const name of ["", "   ", "x".repeat(81)]) {
    const response = await app.request("/api/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...provider, modelNames: { "model-a": name } }),
    });
    expect(response.status).toBe(400);
  }
});

describe("model connection test", () => {
  let server: Server;
  let status = 200;
  let requests: { authorization?: string; body?: any }[];
  const base = () =>
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  beforeEach(async () => {
    status = 200;
    requests = [];
    server = createServer(async (request, response) => {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      requests.push({
        authorization: request.headers.authorization,
        body: raw ? JSON.parse(raw) : undefined,
      });
      if (status !== 200) {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: { message: "fixture-secret" } }));
        return;
      }
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(
        `data: ${JSON.stringify({
          id: "test",
          object: "chat.completion.chunk",
          created: 1,
          model: "model-a",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "OK" },
              finish_reason: null,
            },
          ],
        })}\n\n`,
      );
      response.end(
        `data: ${JSON.stringify({
          id: "test",
          object: "chat.completion.chunk",
          created: 1,
          model: "model-a",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  it("sends one minimal request and reports success", async () => {
    const result = await testModelConnection({
      ...provider,
      model: "model-a",
      models: ["model-a"],
      baseUrl: base(),
    });
    expect(result).toMatchObject({ ok: true });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].authorization).toBe("Bearer fixture-secret");
    expect(requests[0].body.model).toBe("model-a");
    expect(requests[0].body.tools).toBeUndefined();
    expect(requests[0].body.messages).toEqual([
      { role: "user", content: "Reply with OK." },
    ]);
  });
  it.each([
    [401, "authentication"],
    [429, "rateLimited"],
    [404, "modelNotFound"],
    [500, "requestFailed"],
  ] as const)(
    "classifies HTTP %s as %s without leaking the response",
    async (code, reason) => {
      status = code;
      const result = await testModelConnection({
        ...provider,
        models: ["model-a"],
        baseUrl: base(),
      });
      expect(result).toMatchObject({ ok: false, reason, httpStatus: code });
      expect(JSON.stringify(result)).not.toContain("fixture-secret");
    },
  );
  it("rejects testing a custom provider without an API URL", async () => {
    const app = createApp(new SettingsStore(join(directory, "providers.json")));
    const response = await app.request("/api/providers/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: { ...provider, baseUrl: "", apiKey: "fixture-secret" },
      }),
    });
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });
  it("classifies an unauthenticated native subscription as authentication", async () => {
    const model = nativeProvider("openai-codex")!.getModels()[0]!.id;
    const auth = new ProviderAuthService(join(directory, "provider-auth.json"));
    const result = await testModelConnection(
      {
        id: "codex",
        name: "Codex",
        kind: "native",
        nativeProvider: "openai-codex",
        model,
        apiKey: "",
      },
      undefined,
      await auth.runtime(),
    );
    expect(result).toMatchObject({ ok: false, reason: "authentication" });
  });
  it("classifies an expired credential whose OAuth refresh fails as authentication", async () => {
    const model = nativeProvider("openai-codex")!.getModels()[0]!.id;
    const authPath = join(directory, "provider-auth.json");
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    writeFileSync(
      authPath,
      JSON.stringify({
        "openai-codex": {
          type: "oauth",
          access: `${encode({ alg: "none", typ: "JWT" })}.${encode({
            "https://api.openai.com/auth": { chatgpt_account_id: "acct" },
          })}.sig`,
          refresh: "refresh",
          expires: Date.now() - 3_600_000,
        },
      }),
    );
    const auth = new ProviderAuthService(authPath);
    const runtime = await auth.runtime();
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "invalid_grant" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );
    try {
      const result = await testModelConnection(
        {
          id: "codex",
          name: "Codex",
          kind: "native",
          nativeProvider: "openai-codex",
          model,
          apiKey: "",
        },
        undefined,
        runtime,
      );
      expect(fetcher).toHaveBeenCalled();
      expect(result).toMatchObject({ ok: false, reason: "authentication" });
      expect(result.httpStatus).toBeUndefined();
    } finally {
      fetcher.mockRestore();
    }
  });
  it.each([
    [429, "rateLimited"],
    [500, "requestFailed"],
  ] as const)(
    "does not misreport stored Codex credentials as authentication on HTTP %s",
    async (code, reason) => {
      const model = nativeProvider("openai-codex")!.getModels()[0]!.id;
      const authPath = join(directory, "provider-auth.json");
      const encode = (value: unknown) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
      writeFileSync(
        authPath,
        JSON.stringify({
          "openai-codex": {
            type: "oauth",
            access: `${encode({ alg: "none", typ: "JWT" })}.${encode({
              "https://api.openai.com/auth": { chatgpt_account_id: "acct" },
            })}.sig`,
            refresh: "refresh",
            expires: Date.now() + 3_600_000,
          },
        }),
      );
      const auth = new ProviderAuthService(authPath);
      const runtime = await auth.runtime();
      expect(runtime.getProviderAuthStatus("openai-codex").configured).toBe(
        false,
      );
      const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "fixture" } }), {
          status: code,
          headers: { "Content-Type": "application/json" },
        }),
      );
      try {
        const result = await testModelConnection(
          {
            id: "codex",
            name: "Codex",
            kind: "native",
            nativeProvider: "openai-codex",
            model,
            apiKey: "",
          },
          undefined,
          runtime,
        );
        expect(fetcher).toHaveBeenCalled();
        expect(result).toMatchObject({ ok: false, reason, httpStatus: code });
      } finally {
        fetcher.mockRestore();
      }
    },
  );
  it("classifies a network failure with stored Codex credentials as requestFailed", async () => {
    const model = nativeProvider("openai-codex")!.getModels()[0]!.id;
    const authPath = join(directory, "provider-auth.json");
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    writeFileSync(
      authPath,
      JSON.stringify({
        "openai-codex": {
          type: "oauth",
          access: `${encode({ alg: "none", typ: "JWT" })}.${encode({
            "https://api.openai.com/auth": { chatgpt_account_id: "acct" },
          })}.sig`,
          refresh: "refresh",
          expires: Date.now() + 3_600_000,
        },
      }),
    );
    const auth = new ProviderAuthService(authPath);
    const runtime = await auth.runtime();
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network down"));
    try {
      const result = await testModelConnection(
        {
          id: "codex",
          name: "Codex",
          kind: "native",
          nativeProvider: "openai-codex",
          model,
          apiKey: "",
        },
        undefined,
        runtime,
      );
      expect(fetcher).toHaveBeenCalled();
      expect(result).toMatchObject({ ok: false, reason: "requestFailed" });
      expect(result.httpStatus).toBeUndefined();
    } finally {
      fetcher.mockRestore();
    }
  });
  it("reuses a saved key only for the same connection and never saves", async () => {
    const savedBase = base();
    const settings = new SettingsStore(join(directory, "providers.json"));
    settings.save(
      {
        ...provider,
        baseUrl: savedBase,
        model: "model-b",
        models: ["model-a", "model-b"],
        modelNames: { "model-b": "Beta" },
      },
      provider.id,
    );
    const before = settings.publicSettings();
    const app = createApp(settings);
    const request = (baseUrl: string) =>
      app.request("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: provider.id,
          provider: {
            ...provider,
            baseUrl,
            apiKey: "",
            modelNames: { "model-b": "Edited draft" },
          },
        }),
      });
    const response = await request(savedBase);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(await (await request(savedBase)).text()).not.toContain(
      "fixture-secret",
    );
    expect(requests[0].authorization).toBe("Bearer fixture-secret");
    expect(requests[0].body.model).toBe("model-a");
    expect(settings.publicSettings()).toEqual(before);
    await request(savedBase);
    expect(requests[2].authorization).toBe("Bearer fixture-secret");
    await request(`${savedBase}/different`);
    expect(requests[3].authorization).not.toContain("fixture-secret");
  });
});

it("ignores inherited properties when resolving display names", () => {
  const names = { modelNames: { abc: "A" } };
  expect(modelDisplayName(names, "constructor")).toBe("constructor");
  expect(modelDisplayName(names, "toString")).toBe("toString");
});
