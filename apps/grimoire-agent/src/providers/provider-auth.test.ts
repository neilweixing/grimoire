import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  mkdirSync,
} from "node:fs";
import { zstdDecompressSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProviderAuthService } from "./provider-auth.js";
import { SettingsStore } from "./settings.js";
import { createApp } from "../app.js";
import { providerRuntime, modelThinkingLevels } from "./agent.js";
import { nativeProvider, providerCatalog } from "./provider-catalog.js";
import {
  getSupportedThinkingLevels,
  normalizeContext,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { assistantMessage } from "../demo/demo.js";
import { WorkspaceRegistry } from "../workspaces/workspaces.js";

let directory: string;
let settings: SettingsStore;
let grantTypes: string[];
let exchangeFails = false;
let expiresIn = 3600;
let modelRequests: { url: string; headers: Headers; body: any }[] = [];
const access = (version: string) =>
  `header.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "fixture-account" }, version })).toString("base64url")}.signature`;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-codex-auth-"));
  settings = new SettingsStore(join(directory, "providers.json"));
  modelRequests = [];
  grantTypes = [];
  exchangeFails = false;
  expiresIn = 3600;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (value.endsWith("/oauth/token")) {
        const body = new URLSearchParams(String(init?.body));
        const grant = body.get("grant_type")!;
        grantTypes.push(grant);
        if (exchangeFails)
          return Response.json(
            { error: "private-refresh-token private-code" },
            { status: 400 },
          );
        return Response.json({
          access_token: access(grant),
          refresh_token: "private-refresh-token",
          expires_in: expiresIn,
        });
      }
      if (value.endsWith("/api/accounts/deviceauth/usercode"))
        return Response.json({
          device_auth_id: "private-device-id",
          user_code: "ABCD-EFGH",
          interval: 0,
        });
      if (value.endsWith("/api/accounts/deviceauth/token"))
        return Response.json({
          authorization_code: "private-code",
          code_verifier: "private-verifier",
        });
      if (value === "https://chatgpt.com/backend-api/codex/responses") {
        modelRequests.push({
          url: value,
          headers: new Headers(init?.headers),
          body: JSON.parse(
            new Headers(init?.headers).get("content-encoding") === "zstd"
              ? zstdDecompressSync(init!.body as Uint8Array).toString("utf8")
              : String(init?.body),
          ),
        });
        const item = {
          id: "msg_fixture",
          type: "message",
          role: "assistant",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: "Native Codex response",
              annotations: [],
            },
          ],
        };
        return new Response(
          [
            {
              type: "response.output_item.added",
              output_index: 0,
              item: { ...item, content: [] },
            },
            {
              type: "response.content_part.added",
              output_index: 0,
              content_index: 0,
              part: { type: "output_text", text: "", annotations: [] },
            },
            {
              type: "response.output_text.delta",
              output_index: 0,
              content_index: 0,
              delta: "Native Codex response",
            },
            { type: "response.output_item.done", output_index: 0, item },
            {
              type: "response.completed",
              response: {
                id: "resp_fixture",
                status: "completed",
                output: [item],
                usage: { input_tokens: 10, output_tokens: 3, total_tokens: 13 },
              },
            },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(""),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new Error(`Unexpected network request: ${value}`);
    }),
  );
});
afterEach(async () => {
  await settings.auth.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});
async function browserLogin(auth = settings.auth) {
  const started = await auth.start("browser");
  await vi.waitFor(() =>
    expect(auth.snapshot(started.id).promptId).toBeDefined(),
  );
  const pending = auth.snapshot(started.id);
  const state = new URL(pending.url!).searchParams.get("state")!;
  auth.input(
    started.id,
    pending.promptId!,
    `http://localhost:1455/auth/callback?code=private-code&state=${state}`,
  );
  await vi.waitFor(() =>
    expect(auth.snapshot(started.id).status).toBe("complete"),
  );
  return started.id;
}
it("uses Pi's real browser OAuth flow and private credential storage, survives restart and logs out", async () => {
  expect(await settings.auth.status()).toEqual({ authenticated: false });
  const id = await browserLogin();
  expect(grantTypes).toContain("authorization_code");
  expect(await settings.auth.status()).toEqual({ authenticated: true });
  const path = join(directory, "provider-auth.json");
  expect(readFileSync(path, "utf8")).toContain("private-refresh-token");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const snapshot = JSON.stringify(settings.auth.snapshot(id));
  expect(snapshot).not.toMatch(/private-|signature|url|promptId/);
  const reopened = new ProviderAuthService(path);
  expect(await reopened.status()).toEqual({ authenticated: true });
  await reopened.logout();
  await reopened.dispose();
  expect(await settings.auth.status()).toEqual({ authenticated: false });
});
it("uses Pi's native device-code flow without exposing tokens", async () => {
  const started = await settings.auth.start("device_code");
  await vi.waitFor(() =>
    expect(settings.auth.snapshot(started.id).status).toBe("complete"),
  );
  expect(await settings.auth.status()).toEqual({ authenticated: true });
  expect(grantTypes).toContain("authorization_code");
  expect(JSON.stringify(settings.auth.snapshot(started.id))).not.toContain(
    "private-",
  );
});
it("serializes native refresh for concurrent requests and saves rotated credentials", async () => {
  expiresIn = 1;
  await browserLogin();
  expiresIn = 3600;
  const runtime = await settings.auth.runtime();
  const auth = await Promise.all(
    Array.from({ length: 4 }, () => runtime.getAuth("openai-codex")),
  );
  expect(
    auth.every((value) => value?.auth.apiKey === access("refresh_token")),
  ).toBe(true);
  expect(grantTypes.filter((value) => value === "refresh_token")).toHaveLength(
    1,
  );
  expect(readFileSync(join(directory, "provider-auth.json"), "utf8")).toContain(
    access("refresh_token"),
  );
});
it("cancels native login and rejects duplicate or stale inputs without creating credentials", async () => {
  const started = await settings.auth.start("browser");
  await vi.waitFor(() =>
    expect(settings.auth.snapshot(started.id).promptId).toBeDefined(),
  );
  await expect(settings.auth.start("browser")).rejects.toThrow(
    "already in progress",
  );
  expect(() =>
    settings.auth.input(started.id, crypto.randomUUID(), "code"),
  ).toThrow("expired");
  await settings.auth.cancel(started.id);
  expect(settings.auth.snapshot(started.id)).toEqual({
    id: started.id,
    status: "cancelled",
  });
  expect(await settings.auth.status()).toEqual({ authenticated: false });
  expect(grantTypes).toEqual([]);
});
it("returns safe failure states and validates auth routes", async () => {
  exchangeFails = true;
  const app = createApp(settings, {
    dataDir: join(directory, "data"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "skills"),
  });
  const json = (body: unknown) => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(
    (
      await app.request(
        "/api/provider-auth/login",
        json({ method: "unsupported" }),
      )
    ).status,
  ).toBe(400);
  const started = await (
    await app.request("/api/provider-auth/login", json({ method: "browser" }))
  ).json();
  await vi.waitFor(() =>
    expect(settings.auth.snapshot(started.id).promptId).toBeDefined(),
  );
  const pending = settings.auth.snapshot(started.id);
  const reply = await app.request(
    `/api/provider-auth/login/${started.id}/input`,
    json({ promptId: pending.promptId, value: "private-code" }),
  );
  expect(reply.status).toBe(200);
  await vi.waitFor(() =>
    expect(settings.auth.snapshot(started.id).status).toBe("failed"),
  );
  const output = await (
    await app.request(`/api/provider-auth/login/${started.id}`)
  ).text();
  expect(output).not.toMatch(/private-|access|refresh/);
  expect(
    (
      await app.request("/api/provider-auth/login", {
        ...json({ method: "browser" }),
        headers: { Origin: "https://untrusted.example" },
      })
    ).status,
  ).toBe(403);
  await app.dispose();
});
it("routes Codex calls through the shared native runtime and strips alias API keys", async () => {
  const runtime = await settings.auth.runtime();
  const native = nativeProvider("openai-codex")!;
  const model = native.getModels()[0]!;
  const entry = {
    id: "saved-connection",
    name: "Codex",
    kind: "native" as const,
    nativeProvider: native.id,
    model: model.id,
  };
  const stream = createAssistantMessageEventStream();
  const message = assistantMessage(model);
  stream.push({ type: "done", reason: "stop", message });
  stream.end();
  const dispatch = vi.spyOn(runtime, "streamSimple").mockReturnValue(stream);
  const adapter = providerRuntime(entry, "en", "off", undefined, runtime);
  expect(adapter.model.api).toBe("openai-codex-responses");
  const options = {
    apiKey: "alias-placeholder",
    reasoning: "high" as const,
    sessionId: "chat-id",
  };
  await adapter
    .streamFn(adapter.model, normalizeContext({ messages: [] }), options)
    .result();
  expect(dispatch).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "openai-codex", id: model.id }),
    expect.anything(),
    expect.objectContaining({
      apiKey: undefined,
      sessionId: "chat-id",
      reasoning: "high",
    }),
  );
  expect(modelThinkingLevels(entry)).toEqual(getSupportedThinkingLevels(model));
  const preset = providerCatalog().providers.find(
    (value) => value.id === native.id,
  )!;
  expect(preset.authType).toBe("oauth");
  for (const configured of preset.models)
    expect(configured.thinkingLevels).toEqual(
      getSupportedThinkingLevels(
        native.getModels().find((value) => value.id === configured.id)!,
      ),
    );
});
it("shares native credentials across project sessions and keeps model and reasoning choices scoped", async () => {
  const native = nativeProvider("openai-codex")!;
  const models = native.getModels().slice(0, 2);
  expect(models.length).toBe(2);
  settings.save(
    {
      name: "Codex",
      kind: "native",
      nativeProvider: native.id,
      model: models[0]!.id,
      models: models.map((model) => model.id),
    },
    "connection",
  );
  settings.activate("connection");
  const registry = new WorkspaceRegistry(settings, {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "skills"),
  });
  try {
    await browserLogin();
    const runtime = await settings.auth.runtime();
    const folder = join(directory, "other");
    mkdirSync(folder);
    const other = registry.add(folder);
    const primary = registry.service("default");
    const secondary = registry.service(other.id);
    const first = await primary.supervisor();
    const second = await secondary.supervisor();
    const { metadata } = await first.createThread({ title: "Codex test" });
    await primary.setModel(metadata.id, "connection", models[1]!.id);
    const supported = primary.thinkingLevels("connection", models[1]!.id);
    expect(supported).toEqual(getSupportedThinkingLevels(models[1]!));
    await primary.setThinking(metadata.id, supported.at(-1)!);
    expect((await first.getThread(metadata.id)).metadata.config).toMatchObject({
      provider: "connection",
      modelId: models[1]!.id,
      thinkingLevel: supported.at(-1),
    });
    expect(await second.listThreads()).toEqual([]);
    expect(await settings.auth.runtime()).toBe(runtime);
    await settings.auth.logout();
    expect(await runtime.getAuth("openai-codex")).toBeUndefined();
  } finally {
    await registry.dispose();
  }
});

it("streams through Pi's native Codex transport with OAuth headers and the selected reasoning effort", async () => {
  await browserLogin();
  const native = nativeProvider("openai-codex")!;
  const model = native
    .getModels()
    .find((entry) => getSupportedThinkingLevels(entry).includes("max"))!;
  const adapter = providerRuntime(
    {
      id: "connection",
      name: "Codex",
      kind: "native",
      nativeProvider: native.id,
      model: model.id,
    },
    "en",
    "max",
    undefined,
    await settings.auth.runtime(),
  );
  const message = await adapter
    .streamFn(
      adapter.model,
      normalizeContext({
        messages: [{ role: "user", content: "Hello", timestamp: 1 }],
      }),
      { transport: "sse", reasoning: "max", maxRetries: 0 },
    )
    .result();
  expect(message.stopReason, message.errorMessage).toBe("stop");
  expect(message.content).toContainEqual({
    type: "text",
    text: "Native Codex response",
    textSignature: expect.anything(),
  });
  expect(modelRequests).toHaveLength(1);
  expect(modelRequests[0]!.headers.get("authorization")).toBe(
    `Bearer ${access("authorization_code")}`,
  );
  expect(modelRequests[0]!.headers.get("chatgpt-account-id")).toBe(
    "fixture-account",
  );
  expect(modelRequests[0]!.body.reasoning.effort).toBe(
    model.thinkingLevelMap?.max ?? "max",
  );
  expect(modelRequests[0]!.body.model).toBe(model.id);
  await settings.auth.logout();
  const denied = await adapter
    .streamFn(adapter.model, normalizeContext({ messages: [] }), {
      transport: "sse",
      maxRetries: 0,
    })
    .result();
  expect(denied.stopReason).toBe("error");
  expect(modelRequests).toHaveLength(1);
});

it("generates and persists a Codex chat title through the shared authenticated runtime", async () => {
  await browserLogin();
  const native = nativeProvider("openai-codex")!;
  const model = native.getModels()[0]!;
  settings.save(
    {
      name: "Codex",
      kind: "native",
      nativeProvider: native.id,
      model: model.id,
    },
    "connection",
  );
  settings.activate("connection");
  const registry = new WorkspaceRegistry(settings, {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "skills"),
  });
  try {
    const service = registry.service("default");
    const id = await service.importConversation({
      id: crypto.randomUUID(),
      title: "New chat",
      createdAt: Date.now(),
      messages: [
        {
          id: "user",
          role: "user",
          status: "complete",
          content: [{ type: "text", text: "Explain async and await" }],
        },
        {
          id: "assistant",
          role: "assistant",
          status: "complete",
          content: [{ type: "text", text: "Existing response" }],
        },
      ],
    });
    await service.setModel(id, "connection", model.id);
    const runtime = await settings.auth.runtime();
    const stream = createAssistantMessageEventStream();
    const response = assistantMessage(model);
    response.content = [{ type: "text", text: '{"title":"Async and await"}' }];
    stream.push({ type: "done", reason: "stop", message: response });
    stream.end();
    const dispatch = vi.spyOn(runtime, "streamSimple").mockReturnValue(stream);
    expect(await service.generateTitle(id)).toBe("Async and await");
    expect(
      (await (await service.supervisor()).getThread(id)).metadata.title,
    ).toBe("Async and await");
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ provider: native.id, id: model.id }),
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({ role: "user" }),
        ]),
      }),
      expect.objectContaining({
        apiKey: undefined,
        reasoning: undefined,
        maxTokens: 512,
      }),
    );
    expect(dispatch.mock.calls[0]![1].tools).toBeUndefined();
  } finally {
    await registry.dispose();
  }
});
