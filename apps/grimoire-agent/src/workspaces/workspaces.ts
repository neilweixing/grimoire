import {
  workspaceSchema,
  type IntegrationSnapshot,
  type Workspace,
  type WorkspaceFileContent,
  type WorkspaceFileSearch,
  type WorkspaceFileTree,
  type WorkspaceGit,
  type WorkspaceGitDiff,
  type WorkspaceGitDiffScope,
  type WorkspaceGitStatus,
} from "@grimoire/core";
import {
  readWorkspaceFileContent,
  readWorkspaceFileTree,
  readWorkspaceRawFile,
  searchWorkspaceFiles,
} from "./files.js";
import {
  readWorkspaceGitBranch,
  readWorkspaceGitDiff,
  readWorkspaceMultiGitStatus,
} from "./git.js";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  statSync,
  rmSync,
} from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, isAbsolute, join, resolve, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { defaultPiDataDir } from "../runtime-paths.js";
import { z } from "zod";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { PiService, type PiServiceOptions } from "../sessions/pi-service.js";
import { PolicyError } from "../execution/policy-error.js";
import { SettingsStore } from "../providers/settings.js";
import { IntegrationStore } from "../integrations/integrations.js";
import { WorkspaceCatalogReader } from "./catalog-reader.js";
import { CatalogHub } from "./catalog-hub.js";
import { JsonFileStore } from "../shared/json-file-store.js";

/** Each service rescans the shared skill roots itself and all services share one plugin store, so identical issues would otherwise repeat per opened workspace. */
function dedupeIssues(issues: IntegrationSnapshot["diagnostics"]) {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${issue.source ?? ""}\u0000${issue.path ?? ""}\u0000${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const DEFAULT_GLOBAL_HOST_LIMIT = 24;

/** Each registered folder owns its session store, policy state, and executor. */
export class WorkspaceRegistry {
  readonly integrations: IntegrationStore;
  readonly catalog: WorkspaceCatalogReader;
  readonly hub: CatalogHub;
  private updatingIntegrations = false;
  private entries: Workspace[];
  private readonly services = new Map<string, PiService>();
  private readonly removing = new Set<string>();
  private readonly dataDir: string;
  private readonly path: string;
  private readonly store: JsonFileStore<Workspace[]>;
  private readonly globalHostLimit: number;
  constructor(
    private readonly settings: SettingsStore,
    private readonly options: PiServiceOptions = {},
  ) {
    this.dataDir = resolve(options.dataDir ?? defaultPiDataDir);
    this.globalHostLimit = options.globalHostLimit ?? DEFAULT_GLOBAL_HOST_LIMIT;
    mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const integrationDir = resolve(
      options.integrationDir ?? join(this.dataDir, "integrations"),
    );
    this.integrations = new IntegrationStore(
      integrationDir,
      integrationDir,
      options.globalSkillRoot,
      options.systemSkillRoot,
    );
    this.path = join(this.dataDir, "workspaces.json");
    this.store = new JsonFileStore<Workspace[]>(this.path);
    this.catalog = new WorkspaceCatalogReader((id) => {
      const entry = this.workspaceEntry(id);
      return {
        id: entry.id,
        path: entry.path,
        workspaceDataDir: join(this.dataDir, "workspaces", id),
      };
    });
    this.hub = new CatalogHub(() => this.catalogSnapshot());
    try {
      this.entries = z
        .array(workspaceSchema)
        .parse(JSON.parse(readFileSync(this.path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const configuredRoot =
        options.executor?.root ??
        options.workspace ??
        process.env.GRIMOIRE_WORKSPACE;
      const root = configuredRoot ? resolve(configuredRoot) : undefined;
      if (root) mkdirSync(root, { recursive: true, mode: 0o700 });
      this.entries = root
        ? [
            {
              id: "default",
              name: basename(root) || "Grimoire",
              path: realpathSync(root),
              additionalPaths: [],
            },
          ]
        : [];
      writeFileSync(this.path, JSON.stringify(this.entries, null, 2), {
        mode: 0o600,
      });
    }
  }
  list() {
    return this.entries.map((entry) => ({
      ...entry,
      additionalPaths: [...entry.additionalPaths],
    }));
  }
  /** Read-only runtime counters for diagnostics and performance baselines. */
  async metrics() {
    let totalLiveThreadHosts = 0;
    let totalSubscribedHosts = 0;
    let evictedHostsTotal = 0;
    let openWorkspaces = 0;
    for (const service of this.services.values()) {
      const supervisor = service.initializedSupervisor();
      if (!supervisor) continue;
      openWorkspaces++;
      const metrics = supervisor.hostMetrics();
      totalLiveThreadHosts += metrics.liveHosts;
      totalSubscribedHosts += metrics.subscribedHosts;
      evictedHostsTotal += metrics.evictedHostsTotal;
    }
    return {
      registeredWorkspaces: this.entries.length,
      initializedServices: this.services.size,
      loadedWorkspacesCount: this.services.size,
      openWorkspaces,
      totalLiveThreadHosts,
      totalSubscribedHosts,
      evictedHostsTotal,
    };
  }
  workspacePath(id: string) {
    return this.workspaceEntry(id).path;
  }
  private workspaceEntry(id: string): Workspace {
    const entry = this.entries.find((entry) => entry.id === id);
    if (!entry || this.removing.has(id))
      throw new PolicyError("Workspace not found or unavailable.");
    return entry;
  }
  async git(id: string): Promise<WorkspaceGit> {
    return readWorkspaceGitBranch(this.workspaceEntry(id).path);
  }
  async gitStatus(id: string): Promise<WorkspaceGitStatus> {
    const entry = this.workspaceEntry(id);
    return readWorkspaceMultiGitStatus([entry.path, ...entry.additionalPaths]);
  }
  private resolveWorkspaceFolder(id: string, folder?: string): string {
    const entry = this.workspaceEntry(id);
    const allowedFolders = [entry.path, ...entry.additionalPaths];
    const targetFolder = folder
      ? allowedFolders.find((candidate) => candidate === folder)
      : entry.path;
    if (!targetFolder) {
      throw new PolicyError("Folder does not belong to this workspace.");
    }
    return targetFolder;
  }
  async gitDiff(
    id: string,
    path: string,
    scope: WorkspaceGitDiffScope = "all",
    folder?: string,
  ): Promise<WorkspaceGitDiff> {
    const targetFolder = this.resolveWorkspaceFolder(id, folder);
    return readWorkspaceGitDiff(targetFolder, path, scope);
  }
  async fileTree(
    id: string,
    path = "",
    folder?: string,
  ): Promise<WorkspaceFileTree> {
    const targetFolder = this.resolveWorkspaceFolder(id, folder);
    return readWorkspaceFileTree(targetFolder, path);
  }
  async fileSearch(
    id: string,
    query: string,
    folder?: string,
  ): Promise<WorkspaceFileSearch> {
    const targetFolder = this.resolveWorkspaceFolder(id, folder);
    return searchWorkspaceFiles(targetFolder, query);
  }
  async fileContent(
    id: string,
    path: string,
    folder?: string,
  ): Promise<WorkspaceFileContent> {
    const targetFolder = this.resolveWorkspaceFolder(id, folder);
    return readWorkspaceFileContent(targetFolder, path);
  }
  async fileRaw(
    id: string,
    path: string,
    folder?: string,
  ): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    mimeType: string;
    name: string;
  }> {
    const targetFolder = this.resolveWorkspaceFolder(id, folder);
    return readWorkspaceRawFile(targetFolder, path);
  }
  private persist(entries: Workspace[]) {
    this.store.write(entries);
    this.entries = entries;
  }
  private validateFolder(path: string): string {
    if (!isAbsolute(path))
      throw new PolicyError("Enter an absolute folder path.");
    let canonical: string;
    try {
      canonical = realpathSync(path);
      if (!statSync(canonical).isDirectory()) throw new Error();
    } catch {
      throw new PolicyError("The folder does not exist or is unavailable.");
    }
    const statePath = relative(realpathSync(this.dataDir), canonical);
    const integrationPath = relative(
      realpathSync(this.integrations.agentDir),
      canonical,
    );
    if (
      (!isAbsolute(integrationPath) &&
        integrationPath !== ".." &&
        !integrationPath.startsWith(`..${sep}`)) ||
      !statePath ||
      [
        "agent",
        "integrations",
        "workspaces",
        "metrics",
        "titles",
        "imports",
        "config",
        "desktop",
        "logs",
        "updates",
        "skills",
        "migrations",
        "attachments",
      ].some(
        (name) => statePath === name || statePath.startsWith(`${name}${sep}`),
      )
    )
      throw new PolicyError(
        "Agent state directories cannot be project folders.",
      );
    return canonical;
  }
  private normalizeAdditionalPaths(
    primary: string,
    additionalPaths: readonly string[] = [],
  ): string[] {
    const seen = new Set<string>([primary]);
    const result: string[] = [];
    for (const candidate of additionalPaths) {
      const canonical = this.validateFolder(candidate);
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      result.push(canonical);
    }
    return result;
  }
  add(
    path: string,
    name?: string,
    additionalPaths?: readonly string[],
  ): Workspace {
    const canonical = this.validateFolder(path);
    const extras = this.normalizeAdditionalPaths(canonical, additionalPaths);
    const entry = workspaceSchema.parse({
      id: randomUUID(),
      path: canonical,
      additionalPaths: extras,
      name: name?.trim() || basename(canonical) || "Workspace",
    });
    const next = [...this.entries, entry];
    this.persist(next);
    this.catalog.invalidate(entry.id);
    this.hub.notify(entry.id);
    return entry;
  }
  update(
    id: string,
    input: { name?: string; additionalPaths?: readonly string[] },
  ): Workspace {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (!entry || this.removing.has(id))
      throw new PolicyError("Workspace not found or unavailable.");
    const nextName = input.name !== undefined ? input.name.trim() : entry.name;
    const nextAdditional =
      input.additionalPaths !== undefined
        ? this.normalizeAdditionalPaths(entry.path, input.additionalPaths)
        : entry.additionalPaths;
    const additionalChanged =
      JSON.stringify(entry.additionalPaths) !== JSON.stringify(nextAdditional);
    const updated = workspaceSchema.parse({
      ...entry,
      name: nextName,
      additionalPaths: nextAdditional,
    });
    this.persist(
      this.entries.map((candidate) =>
        candidate.id === id ? updated : candidate,
      ),
    );
    this.catalog.invalidate(id);
    this.hub.notify(id);
    if (additionalChanged) {
      const service = this.services.get(id);
      if (service) void service.reloadProjectResources().catch(() => undefined);
    }
    return updated;
  }
  rename(id: string, name: string) {
    return this.update(id, { name });
  }
  async remove(id: string) {
    if (!this.entries.some((entry) => entry.id === id) || this.removing.has(id))
      throw new PolicyError("Workspace not found or unavailable.");
    this.removing.add(id);
    try {
      await this.services.get(id)?.dispose();
      this.services.delete(id);
      const entry = this.entries.find((entry) => entry.id === id)!;
      if (this.options.clearBrowserData) {
        const stateDir = join(this.dataDir, "workspaces", id);
        // Legacy browser partitions have no ownership index. Resolve them from
        // native session IDs before deleting the project's private session store.
        const sessionRoot = join(stateDir, "agent", "sessions");
        const folders = await readdir(sessionRoot, {
          withFileTypes: true,
        }).catch((error) => {
          if (error.code === "ENOENT") return [];
          throw error;
        });
        const sessions = (
          await Promise.all([
            SessionManager.listAll(sessionRoot),
            ...folders
              .filter((folder) => folder.isDirectory())
              .map((folder) =>
                SessionManager.listAll(join(sessionRoot, folder.name)),
              ),
          ])
        ).flat();
        const sharedPrimary = this.entries.some(
          (candidate) => candidate.id !== id && candidate.path === entry.path,
        );
        if (!sharedPrimary || sessions.length) {
          await this.options.clearBrowserData({
            workspace: entry.path,
            ...(sharedPrimary || sessions.length
              ? { threadIds: sessions.map((session) => session.id) }
              : {}),
          });
        }
      }
      // Remove application-owned state only. The registered source folder is retained.
      rmSync(join(this.dataDir, "workspaces", id), {
        recursive: true,
        force: true,
      });
      this.persist(this.entries.filter((entry) => entry.id !== id));
      this.catalog.invalidate(id);
      this.hub.notify(id);
    } finally {
      this.removing.delete(id);
    }
  }
  service(id = "default") {
    if (this.removing.has(id))
      throw new PolicyError("Project deletion is in progress.");
    const entry = this.entries.find((entry) => entry.id === id);
    if (!entry) throw new PolicyError("Workspace not found.");
    // Never silently recreate a registered project folder that was moved or deleted.
    try {
      if (
        realpathSync(entry.path) !== entry.path ||
        !statSync(entry.path).isDirectory()
      )
        throw new Error();
    } catch {
      throw new PolicyError("The workspace folder is unavailable.");
    }
    let service = this.services.get(id);
    if (!service) {
      service = new PiService(this.settings, {
        ...this.options,
        integrations: this.integrations,
        integrationsUpdating: () => this.updatingIntegrations,
        workspace: entry.path,
        additionalPaths: () =>
          this.entries.find((candidate) => candidate.id === id)
            ?.additionalPaths ?? [],
        executor: id === "default" ? this.options.executor : undefined,
        globalAgentsFile:
          this.options.globalAgentsFile ?? join(this.dataDir, "AGENTS.md"),
        dataDir: join(this.dataDir, "workspaces", id),
        onCatalogChanged: () => {
          this.catalog.invalidate(id);
          this.hub.notify(id);
        },
        onCatalogStateChanged: () => {
          this.catalog.invalidate(id);
          this.hub.notify(id);
          this.enforceHostBudget();
        },
        hostIdleTtlMs: this.options.hostIdleTtlMs,
        onHostIdle: () => this.enforceHostBudget(),
      });
      this.services.set(id, service);
    }
    return service;
  }
  private overlayFor(id: string) {
    const service = this.services.get(id);
    if (!service) return undefined;
    const supervisor = service.initializedSupervisor();
    if (!supervisor) return undefined;
    return <T extends { id: string; status: any; archived?: boolean }>(
      threads: T[],
    ) => supervisor.overlayCatalog(threads);
  }
  async catalogSnapshot() {
    const ids = this.entries
      .map((entry) => entry.id)
      .filter((id) => !this.removing.has(id));
    return this.catalog.snapshot(ids, (id) => this.overlayFor(id));
  }
  async listThreads(id: string, input: { includeArchived?: boolean } = {}) {
    this.workspaceEntry(id);
    return this.catalog.listThreads(id, input, this.overlayFor(id));
  }
  /** Keep the process-wide native host count within the global budget (LRU). */
  enforceHostBudget() {
    const entries: Array<{
      supervisor: NonNullable<ReturnType<PiService["initializedSupervisor"]>>;
      threadId: string;
      idleSince: number;
    }> = [];
    let live = 0;
    for (const service of this.services.values()) {
      const supervisor = service.initializedSupervisor();
      if (!supervisor) continue;
      live += supervisor.hostMetrics().liveHosts;
      for (const host of supervisor.evictableHosts(0, true))
        entries.push({ supervisor, ...host });
    }
    if (live <= this.globalHostLimit) return;
    entries.sort((left, right) => left.idleSince - right.idleSince);
    let remaining = live - this.globalHostLimit;
    for (const entry of entries) {
      if (remaining <= 0) break;
      remaining--;
      void entry.supervisor
        .evictHost(entry.threadId)
        .then((evicted) => {
          if (evicted) this.hub.notify();
        })
        .catch(() => undefined);
    }
  }
  syncProviders() {
    for (const service of this.services.values()) service.syncProviders();
  }
  async integrationSnapshot() {
    const globalSkills = this.integrations.skills.globalSettingsSnapshot();
    const snapshots = await Promise.all(
      [...this.services.values()].map((service) =>
        service.integrationSnapshot(),
      ),
    );
    const tools = new Map(
      snapshots.flatMap((s) => s.tools).map((tool) => [tool.name, tool]),
    );
    return {
      config: this.integrations.config(),
      skills: globalSkills.skills,
      diagnostics: dedupeIssues([
        ...globalSkills.diagnostics.map((issue) => ({
          ...issue,
          source: "skills" as const,
        })),
        // Session catalogs include project Skills; settings own only global Skills.
        ...snapshots.flatMap((s) =>
          s.diagnostics.filter(
            (issue) => !("source" in issue) || issue.source !== "skills",
          ),
        ),
      ]),
      plugins: this.integrations.plugins.snapshot(),
      tools: [...tools.values()],
      pendingReloads: snapshots.reduce(
        (total, s) => total + s.pendingReloads,
        0,
      ),
    };
  }
  async changeIntegrations(
    action: () => Promise<void> | void,
    installsPackages = false,
  ) {
    if (this.updatingIntegrations)
      throw new PolicyError("An integration update is already in progress.");
    this.updatingIntegrations = true;
    try {
      if (
        installsPackages &&
        [...this.services.values()].some((service) => service.integrationBusy())
      )
        throw new PolicyError(
          "Wait for running tasks to finish before installing or updating plugins.",
        );
      await action();
      for (const service of this.services.values())
        await service.changeIntegrations(() => {});
      return await this.integrationSnapshot();
    } finally {
      this.updatingIntegrations = false;
    }
  }
  async dispose() {
    for (const service of this.services.values()) await service.dispose();
  }
}
