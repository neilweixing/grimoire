import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  existsSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspaceRegistry } from "../apps/grimoire-agent/src/workspaces/workspaces";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";
import { createApp } from "../apps/grimoire-agent/src/app";

let directory: string;
let registry: WorkspaceRegistry;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-workspaces-"));
  registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "data"),
      workspace: join(directory, "project-a"),
    },
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await registry.dispose();
  rmSync(directory, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
it("reads each project's current branch, including unborn branches and linked worktrees", async () => {
  const first = registry.list()[0]!;
  expect(await registry.git(first.id)).toEqual({ branch: null });
  git(first.path, "init", "-q", "-b", "main");
  expect(await registry.git(first.id)).toEqual({ branch: "main" });
  git(
    first.path,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "Fixture",
  );
  const otherPath = join(directory, "linked-worktree");
  git(
    first.path,
    "worktree",
    "add",
    "-q",
    "-b",
    "feature/long-branch-for-metrics",
    otherPath,
  );
  const other = registry.add(otherPath);
  expect(await registry.git(other.id)).toEqual({
    branch: "feature/long-branch-for-metrics",
  });
  vi.stubEnv("GIT_DIR", join(first.path, ".git"));
  vi.stubEnv("GIT_WORK_TREE", first.path);
  expect(await registry.git(other.id)).toEqual({
    branch: "feature/long-branch-for-metrics",
  });
  vi.unstubAllEnvs();
  git(other.path, "branch", "-m", "renamed-branch");
  expect(await registry.git(other.id)).toEqual({ branch: "renamed-branch" });
  git(first.path, "checkout", "--detach", "-q");
  expect(await registry.git(first.id)).toEqual({ branch: null });
  rmSync(other.path, { recursive: true });
  expect(await registry.git(other.id)).toEqual({ branch: null });
  await expect(registry.git("unknown")).rejects.toThrow("Workspace not found");
});

it("returns a workspace-bound Git response without requiring a chat", async () => {
  const app = createApp(new SettingsStore(join(directory, "providers.json")), {
    dataDir: join(directory, "data"),
    workspace: join(directory, "project-a"),
    globalSkillRoot: join(directory, "home-agents"),
    systemSkillRoot: join(directory, "system-skills"),
  });
  try {
    git(join(directory, "project-a"), "init", "-q", "-b", "feature/composer");
    const response = await app.request("/api/pi/workspaces/default/git");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ branch: "feature/composer" });
    expect((await app.request("/api/pi/workspaces/unknown/git")).status).toBe(
      403,
    );
    vi.stubEnv("PATH", join(directory, "no-git-executable"));
    expect(
      await (await app.request("/api/pi/workspaces/default/git")).json(),
    ).toEqual({ branch: null });
  } finally {
    await app.dispose();
  }
});
it("shares the configured Pi root across projects and retains it when removing a project", async () => {
  await registry.dispose();
  const integrationDir = join(directory, ".grimoire", "agent");
  registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      integrationDir,
      workspace: join(directory, "project-a"),
      globalSkillRoot: join(directory, "home-agents"),
      systemSkillRoot: join(directory, "system-skills"),
    },
  );
  const folder = join(directory, "project-b");
  mkdirSync(folder);
  const second = registry.service(registry.add(folder).id);
  expect(registry.service().integrations).toBe(second.integrations);
  expect(second.integrations.agentDir).toBe(integrationDir);
  await registry.integrations.nativeSettings.flush();
  registry.integrations.save({
    mcp: { mcpServers: {} },
    skillPaths: [],
    disabledSkills: [],
  });
  expect(() => registry.add(integrationDir)).toThrow("state directories");
  mkdirSync(join(integrationDir, "npm"));
  expect(() => registry.add(join(integrationDir, "npm"))).toThrow(
    "state directories",
  );
  await registry.remove("default");
  expect(existsSync(join(integrationDir, "grimoire-integrations.json"))).toBe(
    true,
  );
  expect(second.integrations.agentDir).toBe(integrationDir);
});
it("binds each session to a registered folder and refuses cross-workspace thread access", async () => {
  const projectB = join(directory, "project-b");
  mkdirSync(projectB);
  const second = registry.add(projectB);
  const sharedCopy = registry.add(`${projectB}/.`, "Shared copy");
  expect(sharedCopy.id).not.toBe(second.id);
  expect(sharedCopy.path).toBe(second.path);
  const firstService = registry.service("default");
  const secondService = registry.service(second.id);
  await firstService.executor.writeFile("source.ts", "project A");
  await secondService.executor.writeFile("source.ts", "project B");
  const firstId = await firstService.importConversation({
    id: crypto.randomUUID(),
    title: "Project A chat",
    messages: [
      {
        id: "user",
        role: "user",
        status: "complete",
        content: [{ type: "text", text: "Project A" }],
      },
      {
        id: "assistant",
        role: "assistant",
        status: "complete",
        content: [{ type: "text", text: "Ready" }],
      },
    ],
  });
  const routes = piRoutes((id) => registry.service(id));
  const inWorkspace = (id: string) => ({
    headers: { "X-Grimoire-Workspace": id },
  });
  expect(
    (await routes.request(`/threads/${firstId}`, inWorkspace("default")))
      .status,
  ).toBe(200);
  expect(
    (await routes.request(`/threads/${firstId}`, inWorkspace(second.id)))
      .status,
  ).toBe(404);
  expect(
    await (await routes.request("/threads", inWorkspace(second.id))).json(),
  ).toEqual([]);
  const snapshot = await (await firstService.supervisor()).getThread(firstId);
  expect(snapshot.metadata.workspacePath).toBe(firstService.executor.root);
  expect((await firstService.executor.readFile("source.ts")).toString()).toBe(
    "project A",
  );
  expect((await secondService.executor.readFile("source.ts")).toString()).toBe(
    "project B",
  );
  await expect(
    firstService.executor.readFile(join(secondService.workspace, "source.ts")),
  ).rejects.toThrow("outside");
  const override = await routes.request("/threads", {
    method: "POST",
    headers: {
      ...inWorkspace(second.id).headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ workspacePath: firstService.workspace }),
  });
  expect(override.status).toBe(403);
});
it("persists folder registration and rejects missing folders and unknown workspace IDs", () => {
  const projectB = join(directory, "project-b");
  mkdirSync(projectB);
  const second = registry.add(projectB);
  const reopened = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "data"),
      workspace: join(directory, "project-a"),
    },
  );
  expect(reopened.list().find((entry) => entry.id === second.id)?.path).toBe(
    second.path,
  );
  expect(() => registry.add("relative/path")).toThrow("absolute");
  expect(() => registry.add(join(directory, "missing"))).toThrow(
    "does not exist",
  );
  expect(() => registry.service("unknown")).toThrow("not found");
  rmSync(projectB, { recursive: true });
  expect(() => registry.service(second.id)).toThrow("unavailable");
});
it("registers project folders through the namespaced API", async () => {
  const app = createApp(new SettingsStore(join(directory, "providers.json")), {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "data"),
    workspace: join(directory, "project-a"),
  });
  const folder = join(directory, "api-project");
  mkdirSync(folder);
  const response = await app.request("/api/pi/workspaces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: folder, name: "Named project" }),
  });
  expect(response.status).toBe(201);
  const created = await response.json();
  expect(created.name).toBe("Named project");
  const renamed = await app.request(`/api/pi/workspaces/${created.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Renamed project" }),
  });
  expect((await renamed.json()).name).toBe("Renamed project");
  const listing = await app.request("/api/pi/workspaces");
  expect(
    (await listing.json()).some(
      (workspace: { id: string }) => workspace.id === created.id,
    ),
  ).toBe(true);
  expect(
    (
      await app.request("/api/pi/threads", {
        headers: { "X-Grimoire-Workspace": "unregistered" },
      })
    ).status,
  ).toBe(403);
  writeFileSync(join(folder, "code.ts"), "export const value = 1;");
  const removed = await app.request(`/api/pi/workspaces/${created.id}`, {
    method: "DELETE",
  });
  expect(removed.status).toBe(200);
  expect(readFileSync(join(folder, "code.ts"), "utf8")).toContain("value");
  expect(
    (await (await app.request("/api/pi/workspaces")).json()).some(
      (entry: { id: string }) => entry.id === created.id,
    ),
  ).toBe(false);
});

it("deletes project chats and metadata, preserves code and other projects, and supports deleting the last project", async () => {
  const otherPath = join(directory, "other-project");
  mkdirSync(otherPath);
  const other = registry.add(otherPath);
  const legacy = () => ({
    id: crypto.randomUUID(),
    title: "Saved chat",
    messages: [
      {
        id: "user",
        role: "user" as const,
        status: "complete" as const,
        content: [{ type: "text" as const, text: "Task" }],
      },
      {
        id: "assistant",
        role: "assistant" as const,
        status: "complete" as const,
        content: [{ type: "text" as const, text: "Done" }],
      },
    ],
  });
  const first = registry.service("default");
  const second = registry.service(other.id);
  const firstId = await first.importConversation(legacy());
  const secondId = await second.importConversation(legacy());
  await first.executor.writeFile("code.ts", "project A");
  await second.executor.writeFile("code.ts", "project B");
  registry.rename(other.id, "Renamed");
  expect(registry.list().find((entry) => entry.id === other.id)?.path).toBe(
    other.path,
  );
  await registry.remove("default");
  expect(() => registry.service("default")).toThrow("not found");
  expect(existsSync(join(directory, "data", "workspaces", "default"))).toBe(
    false,
  );
  expect(readFileSync(join(directory, "project-a", "code.ts"), "utf8")).toBe(
    "project A",
  );
  expect(
    (await (await second.supervisor()).getThread(secondId)).metadata.title,
  ).toBe("Saved chat");
  expect(firstId).not.toBe(secondId);
  await registry.remove(other.id);
  expect(registry.list()).toEqual([]);
  expect(existsSync(join(directory, "data", "workspaces", other.id))).toBe(
    false,
  );
  expect(readFileSync(join(other.path, "code.ts"), "utf8")).toBe("project B");
  const reopened = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "data"),
      workspace: join(directory, "project-a"),
    },
  );
  expect(reopened.list()).toEqual([]);
});

it("omits projects under deletion from catalog snapshots and hub refreshes", async () => {
  const otherPath = join(directory, "project-b");
  mkdirSync(otherPath, { recursive: true });
  const other = registry.add(otherPath);
  const defaultId = registry.list()[0]!.id;
  let finish!: () => void;
  const registryWithSlowCleanup = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "data"),
      workspace: join(directory, "project-a"),
      clearBrowserData: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    },
  );
  try {
    const entries = registryWithSlowCleanup.list();
    expect(entries.some((entry) => entry.id === defaultId)).toBe(true);
    const removing = registryWithSlowCleanup.remove(defaultId);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const snapshot = await registryWithSlowCleanup.catalogSnapshot();
    expect(
      snapshot.workspaces.some((workspace) => workspace.id === defaultId),
    ).toBe(false);
    expect(
      snapshot.workspaces.some((workspace) => workspace.id === other.id),
    ).toBe(true);
    await registryWithSlowCleanup.hub.flush().catch(() => undefined);
    finish();
    await removing;
  } finally {
    await registryWithSlowCleanup.dispose();
  }
});

it("supports multi-folder projects sharing a primary folder with isolated sandboxes, dynamic updates, and missing-folder tolerance", async () => {
  const frontend = join(directory, "frontend");
  const backend = join(directory, "backend");
  const docs = join(directory, "docs");
  mkdirSync(frontend);
  mkdirSync(backend);
  mkdirSync(docs);

  const projectA = registry.add(frontend, "Project A", [backend]);
  const projectB = registry.add(frontend, "Project B", [docs]);
  expect(projectA.id).not.toBe(projectB.id);
  expect(projectA.path).toBe(projectB.path);
  expect(projectA.additionalPaths).toEqual([realpathSync(backend)]);

  const serviceA = registry.service(projectA.id);
  const serviceB = registry.service(projectB.id);

  await serviceA.executor.writeFile(join(frontend, "a.txt"), "frontend-a");
  await serviceA.executor.writeFile(join(backend, "b.txt"), "backend-a");
  await expect(
    serviceA.executor.writeFile(join(docs, "d.txt"), "blocked"),
  ).rejects.toThrow("outside");

  await serviceB.executor.writeFile(join(docs, "d.txt"), "docs-b");
  await expect(
    serviceB.executor.writeFile(join(backend, "b2.txt"), "blocked"),
  ).rejects.toThrow("outside");

  // Updating additionalPaths takes effect immediately without recreating PiService.
  const updatedA = registry.update(projectA.id, {
    name: "Project A Updated",
    additionalPaths: [],
  });
  expect(updatedA.name).toBe("Project A Updated");
  expect(updatedA.additionalPaths).toEqual([]);
  await expect(
    serviceA.executor.writeFile(join(backend, "b3.txt"), "blocked"),
  ).rejects.toThrow("outside");

  // Missing additional folder must not break the project.
  rmSync(docs, { recursive: true });
  await serviceB.executor.writeFile(join(frontend, "still-works.txt"), "ok");
  expect(
    (
      await serviceB.executor.readFile(join(frontend, "still-works.txt"))
    ).toString(),
  ).toBe("ok");

  // Persistence and legacy workspaces.json compatibility.
  const reopened = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "data"),
      workspace: join(directory, "project-a"),
    },
  );
  try {
    expect(reopened.list().find((e) => e.id === projectA.id)?.name).toBe(
      "Project A Updated",
    );
    expect(reopened.list().find((e) => e.id === projectB.id)?.path).toBe(
      projectB.path,
    );
  } finally {
    await reopened.dispose();
  }

  // Legacy workspaces.json without additionalPaths defaults to [].
  const legacyDir = join(directory, "legacy-data");
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(
    join(legacyDir, "workspaces.json"),
    JSON.stringify([{ id: "default", name: "Legacy", path: projectA.path }]),
  );
  const legacy = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: legacyDir,
    },
  );
  try {
    expect(legacy.list()[0]?.additionalPaths).toEqual([]);
  } finally {
    await legacy.dispose();
  }
});

it("discovers project skills from additional folders with primary-first precedence", async () => {
  const frontend = join(directory, "skills-frontend");
  const backend = join(directory, "skills-backend");
  const makeSkill = (
    root: string,
    folder: string,
    name: string,
    desc: string,
  ) => {
    const dir = join(root, folder, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${desc}\n---\n\n${desc}\n`,
    );
  };
  makeSkill(frontend, ".agents/skills", "shared-skill", "Primary version");
  makeSkill(backend, ".agents/skills", "shared-skill", "Backend version");
  makeSkill(backend, ".pi/skills", "backend-only", "Backend only skill");

  const project = registry.add(frontend, "Multi Skill", [backend]);
  const skills = await registry.service(project.id).availableSkills();
  const shared = skills.find((skill) => skill.name === "shared-skill");
  const extra = skills.find((skill) => skill.name === "backend-only");
  expect(shared?.description).toBe("Primary version");
  expect(extra?.description).toBe("Backend only skill");
});

it("refreshes project resources when additionalPaths changes via update", async () => {
  const frontend = join(directory, "reload-frontend");
  const backend = join(directory, "reload-backend");
  mkdirSync(frontend);
  mkdirSync(backend);
  const project = registry.add(frontend, "Reload test");
  const service = registry.service(project.id);
  const reloadSpy = vi
    .spyOn(service, "reloadProjectResources")
    .mockResolvedValue(undefined);
  registry.update(project.id, { name: "Renamed only" });
  expect(reloadSpy).not.toHaveBeenCalled();
  registry.update(project.id, { additionalPaths: [backend] });
  expect(reloadSpy).toHaveBeenCalledTimes(1);
});

it("scopes browser cleanup to the deleted project when two projects share the same primary folder", async () => {
  const frontend = join(directory, "shared-browser-frontend");
  const backend = join(directory, "shared-browser-backend");
  mkdirSync(frontend);
  mkdirSync(backend);
  const clearBrowserData = vi.fn(async () => {});
  const sharedRegistry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "shared-browser-data"),
      clearBrowserData,
    },
  );
  try {
    const projectA = sharedRegistry.add(frontend, "A");
    const projectB = sharedRegistry.add(frontend, "B", [backend]);
    // Deleting empty project B must not clear project A's browser partitions.
    await sharedRegistry.remove(projectB.id);
    expect(clearBrowserData).not.toHaveBeenCalled();

    const projectC = sharedRegistry.add(frontend, "C", [backend]);
    const threadId = await sharedRegistry
      .service(projectC.id)
      .importConversation({
        id: crypto.randomUUID(),
        title: "Project C chat",
        messages: [
          {
            id: "u",
            role: "user",
            status: "complete",
            content: [{ type: "text", text: "Hi" }],
          },
        ],
      });
    await sharedRegistry.remove(projectC.id);
    expect(clearBrowserData).toHaveBeenCalledWith({
      workspace: projectA.path,
      threadIds: [threadId],
    });
  } finally {
    await sharedRegistry.dispose();
  }
});
