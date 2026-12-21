import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { WorkspaceRegistry } from "../apps/grimoire-agent/src/workspaces/workspaces";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let registry: WorkspaceRegistry;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-workspace-metrics-"));
  const paths = Array.from({ length: 5 }, (_, index) => {
    const path = join(directory, `project-${index}`);
    mkdirSync(path, { recursive: true });
    return path;
  });
  registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      globalSkillRoot: join(directory, "global"),
      systemSkillRoot: join(directory, "system"),
    },
  );
  for (const path of paths) registry.add(path);
});
afterEach(async () => {
  await registry.dispose();
  rmSync(directory, { recursive: true, force: true });
});

it("reports registered workspaces without initializing any Pi service", async () => {
  expect(await registry.metrics()).toEqual({
    registeredWorkspaces: 5,
    initializedServices: 0,
    loadedWorkspacesCount: 0,
    openWorkspaces: 0,
    totalLiveThreadHosts: 0,
    totalSubscribedHosts: 0,
    evictedHostsTotal: 0,
  });
  const [first] = registry.list();
  const service = registry.service(first!.id);
  await service.supervisor();
  expect(await registry.metrics()).toEqual({
    registeredWorkspaces: 5,
    initializedServices: 1,
    loadedWorkspacesCount: 1,
    openWorkspaces: 1,
    totalLiveThreadHosts: 0,
    totalSubscribedHosts: 0,
    evictedHostsTotal: 0,
  });
});
