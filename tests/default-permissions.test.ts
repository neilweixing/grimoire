import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { UserPreferencesStore } from "../apps/grimoire-agent/src/preferences/user-preferences";

let directory: string;
let app: ReturnType<typeof createApp>;
let preferences: UserPreferencesStore;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-default-permissions-"));
  preferences = new UserPreferencesStore(join(directory, "preferences.json"));
  app = createApp(new SettingsStore(join(directory, "providers.json")), {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "skills"),
    preferences,
    allowFullAccess: true,
  });
});
afterEach(async () => {
  await app.dispose();
  rmSync(directory, { recursive: true, force: true });
});
const request = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
async function createThread(workspaceId = "default") {
  const response = await app.request("/api/pi/threads", {
    ...request({}),
    headers: {
      "Content-Type": "application/json",
      "X-Grimoire-Workspace": workspaceId,
    },
  });
  expect(response.status).toBe(201);
  const snapshot = await response.json();
  return snapshot.metadata.id as string;
}
async function mode(id?: string, workspaceId = "default") {
  const response = await app.request(
    id ? `/api/pi/threads/${id}/execution` : "/api/pi/execution",
    { headers: { "X-Grimoire-Workspace": workspaceId } },
  );
  expect(response.status).toBe(200);
  return (await response.json()).mode;
}

it("uses the current saved default for new chats across projects and preserves existing choices", async () => {
  const first = await createThread();
  expect(await mode(first)).toBe("workspace");
  const saved = await app.request("/api/preferences", {
    ...request({ defaultPermissionMode: "read-only" }),
    method: "PUT",
  });
  expect(saved.status).toBe(200);
  expect(await mode()).toBe("read-only");
  const second = await createThread();
  expect(await mode(second)).toBe("read-only");
  expect(await mode(first)).toBe("workspace");
  const project = join(directory, "another-project");
  mkdirSync(project);
  const added = await app.request(
    "/api/pi/workspaces",
    request({ path: project }),
  );
  expect(added.status).toBe(201);
  const workspace = await added.json();
  const third = await createThread(workspace.id);
  expect(await mode(third, workspace.id)).toBe("read-only");
  preferences.update({ defaultPermissionMode: "workspace" });
  expect(await mode(second)).toBe("read-only");
  expect(await mode(await createThread())).toBe("workspace");
});

it("applies the saved full-access default to new chats without another acknowledgement", async () => {
  preferences.update({ defaultPermissionMode: "full" });
  const id = await createThread();
  expect(await mode()).toBe("full");
  expect(await mode(id)).toBe("full");
  expect(await mode(await createThread())).toBe("full");
  preferences.update({ defaultPermissionMode: "workspace" });
  expect(await mode(id)).toBe("full");
  const manual = await createThread();
  expect(await mode(manual)).toBe("workspace");
  const executionPath = `/api/pi/threads/${manual}/execution`;
  const denied = await app.request(executionPath, {
    ...request({ mode: "full" }),
    method: "PUT",
  });
  expect(denied.status).toBe(403);
  expect(await mode(manual)).toBe("workspace");
  const confirmed = await app.request(executionPath, {
    ...request({ mode: "full", acknowledgeFullAccess: true }),
    method: "PUT",
  });
  expect(confirmed.status).toBe(200);
  expect(await mode(manual)).toBe("full");
  expect(await mode(await createThread())).toBe("workspace");
});

it("does not activate a full-access default when the server disables full access", async () => {
  await app.dispose();
  preferences.update({ defaultPermissionMode: "full" });
  app = createApp(new SettingsStore(join(directory, "providers.json")), {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "skills"),
    preferences,
    allowFullAccess: false,
  });
  expect(await mode()).toBe("workspace");
  expect(await mode(await createThread())).toBe("workspace");
});
