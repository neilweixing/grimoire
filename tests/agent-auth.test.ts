import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  createAgentToken,
  injectAgentAuthHeader,
  shouldInjectAgentToken,
} from "../apps/grimoire-desktop/src/profile/agent-auth.cjs";
import { takeAgentToken } from "../apps/grimoire-agent/src/auth-token";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

const token = "a".repeat(64);
let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-agent-auth-"));
  mkdirSync(join(directory, "project"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const create = () =>
  createApp(new SettingsStore(join(directory, "providers.json")), {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "empty-skills"),
    authToken: token,
    allowedOrigins: ["http://127.0.0.1:5174"],
  });

it("rejects unauthenticated API access while keeping health minimal", async () => {
  const app = create();
  try {
    const health = await app.request("/api/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      status: "ok",
      name: "grimoire-agent",
    });
    for (const path of [
      "/api/providers",
      "/api/pi/workspaces",
      "/api/preferences",
      "/api/pi/catalog",
    ]) {
      const response = await app.request(path);
      expect(response.status, path).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  } finally {
    await app.dispose();
  }
});

it("accepts only the matching token and keeps streaming authorized", async () => {
  const app = create();
  try {
    const unauthorized = await app.request("/api/providers", {
      headers: { "X-Grimoire-Token": "b".repeat(64) },
    });
    expect(unauthorized.status).toBe(401);
    const authorized = await app.request("/api/providers", {
      headers: { "X-Grimoire-Token": token },
    });
    expect(authorized.status).toBe(200);
    const wrongLength = await app.request("/api/providers", {
      headers: { "X-Grimoire-Token": "short" },
    });
    expect(wrongLength.status).toBe(401);
    const workspace = await app
      .request("/api/pi/workspaces", {
        headers: { "X-Grimoire-Token": token },
      })
      .then((response) => response.json());
    const created = await app.request("/api/pi/threads", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Grimoire-Token": token,
        "X-Grimoire-Workspace": workspace[0].id,
      },
      body: JSON.stringify({ title: "Authorized chat" }),
    });
    expect(created.status).toBe(201);
    const thread = await created.json();
    const events = await app.request(
      `/api/pi/threads/${thread.metadata.id}/events?snapshot=false`,
      { headers: { "X-Grimoire-Token": token } },
    );
    expect(events.status).toBe(200);
    expect(events.headers.get("content-type")).toContain("text/event-stream");
    await events.body?.cancel();
    const anonymous = await app.request(
      `/api/pi/threads/${thread.metadata.id}/events?snapshot=false`,
    );
    expect(anonymous.status).toBe(401);
  } finally {
    await app.dispose();
  }
});

it("accepts configured development origins", async () => {
  const app = create();
  try {
    const accepted = await app.request("/api/providers", {
      headers: {
        Origin: "http://127.0.0.1:5174",
        "X-Grimoire-Token": token,
      },
    });
    expect(accepted.status).toBe(200);
    const rejected = await app.request("/api/providers", {
      headers: {
        Origin: "http://127.0.0.1:9999",
        "X-Grimoire-Token": token,
      },
    });
    expect(rejected.status).toBe(403);
  } finally {
    await app.dispose();
  }
});

it("removes the launch token from the environment for child processes", () => {
  const env = { GRIMOIRE_AGENT_TOKEN: token, PATH: "/usr/bin" };
  expect(takeAgentToken(env)).toBe(token);
  expect(env).toEqual({ PATH: "/usr/bin" });
  expect(takeAgentToken({ PATH: "/usr/bin" })).toBeUndefined();
  const created = createAgentToken();
  expect(created).toMatch(/^[0-9a-f]{64}$/);
});

it("injects the token only for the main window's same-origin API requests", () => {
  const origin = "http://127.0.0.1:43123";
  const options = { token, windowWebContentsId: 7, appOrigin: origin };
  expect(shouldInjectAgentToken(`${origin}/api/providers`, 7, 7, origin)).toBe(
    true,
  );
  expect(
    shouldInjectAgentToken(`${origin}/api/catalog/events`, 7, 7, origin),
  ).toBe(true);
  // Embedded browser views have their own webContents IDs and partitions.
  expect(shouldInjectAgentToken(`${origin}/api/providers`, 8, 7, origin)).toBe(
    false,
  );
  expect(shouldInjectAgentToken(`${origin}/`, 7, 7, origin)).toBe(false);
  expect(
    shouldInjectAgentToken("http://127.0.0.1:9999/api/providers", 7, 7, origin),
  ).toBe(false);
  expect(
    injectAgentAuthHeader(
      {
        url: `${origin}/api/providers`,
        webContentsId: 7,
        requestHeaders: { Accept: "application/json" },
      },
      options,
    ).requestHeaders,
  ).toEqual({
    Accept: "application/json",
    "X-Grimoire-Token": token,
  });
  expect(
    injectAgentAuthHeader(
      {
        url: `${origin}/api/providers`,
        webContentsId: 8,
        requestHeaders: { Accept: "application/json" },
      },
      options,
    ).requestHeaders,
  ).toEqual({ Accept: "application/json" });
});
