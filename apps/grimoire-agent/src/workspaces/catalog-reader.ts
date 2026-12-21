import {
  SessionManager,
  type SessionInfo,
} from "@earendil-works/pi-coding-agent";
import type { CatalogThread, CatalogWorkspace } from "@grimoire/core";
import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

export type { CatalogThread, CatalogWorkspace };

export type CatalogSnapshot = {
  workspaces: CatalogWorkspace[];
  threads: CatalogThread[];
};

export type CatalogWorkspaceInfo = {
  id: string;
  path: string;
  workspaceDataDir: string;
};

export type CatalogOverlay = (
  threads: CatalogThread[],
) => Promise<CatalogThread[]> | CatalogThread[];

/** Read workspace session catalogs without instantiating PiService or a thread host. */
export class WorkspaceCatalogReader {
  private readonly cache = new Map<string, CatalogThread[]>();
  private readonly pending = new Map<string, Promise<CatalogThread[]>>();
  private readonly generations = new Map<string, number>();

  constructor(
    private readonly resolveWorkspace: (id: string) => CatalogWorkspaceInfo,
  ) {}

  invalidate(workspaceId?: string) {
    if (workspaceId === undefined) {
      this.cache.clear();
      this.pending.clear();
      for (const [id, generation] of this.generations)
        this.generations.set(id, generation + 1);
      return;
    }
    this.cache.delete(workspaceId);
    this.pending.delete(workspaceId);
    this.generations.set(
      workspaceId,
      (this.generations.get(workspaceId) ?? 0) + 1,
    );
  }

  async listThreads(
    workspaceId: string,
    input: { includeArchived?: boolean } = {},
    overlay?: CatalogOverlay,
  ): Promise<CatalogThread[]> {
    const cached = await this.cached(workspaceId);
    const threads = overlay ? await overlay(cached) : cached;
    return input.includeArchived
      ? threads
      : threads.filter((thread) => !thread.archived);
  }

  async snapshot(
    workspaceIds: string[],
    overlayFor?: (workspaceId: string) => CatalogOverlay | undefined,
  ): Promise<CatalogSnapshot> {
    const workspaces = await Promise.all(
      workspaceIds.map(async (id) => {
        const entry = this.resolveWorkspace(id);
        return {
          id,
          path: entry.path,
          threads: await this.listThreads(id, {}, overlayFor?.(id)),
        };
      }),
    );
    return {
      workspaces,
      threads: workspaces.flatMap((workspace) => workspace.threads),
    };
  }

  private async cached(workspaceId: string) {
    const hit = this.cache.get(workspaceId);
    if (hit) return hit;
    const inFlight = this.pending.get(workspaceId);
    if (inFlight) return inFlight;
    const generation = this.generations.get(workspaceId) ?? 0;
    const task = this.read(workspaceId)
      .then((threads) => {
        // A read that started before invalidation must not repopulate cache.
        if ((this.generations.get(workspaceId) ?? 0) === generation)
          this.cache.set(workspaceId, threads);
        return threads;
      })
      .finally(() => {
        if (this.pending.get(workspaceId) === task)
          this.pending.delete(workspaceId);
      });
    this.pending.set(workspaceId, task);
    return task;
  }

  private async read(workspaceId: string): Promise<CatalogThread[]> {
    const entry = this.resolveWorkspace(workspaceId);
    const cwd = resolve(entry.path);
    const sessionRoot = join(entry.workspaceDataDir, "agent", "sessions");
    const sessionDir = sessionDirectory(
      cwd,
      join(entry.workspaceDataDir, "agent"),
    );
    const infos = await SessionManager.list(cwd, sessionDir);
    const byId = new Map<string, SessionInfo>();
    for (const info of infos) byId.set(info.id, info);
    // Older profiles kept sessions in nested folders beneath the workspace
    // store. Include matching session files from those folders so previously
    // recorded chats remain visible after directory layout changes.
    for (const legacy of await legacySessionInfos(
      sessionRoot,
      sessionDir,
      cwd,
    )) {
      if (!byId.has(legacy.id)) byId.set(legacy.id, legacy);
    }
    const threads = [...byId.values()].map((info) =>
      mapSessionInfo(info, workspaceId),
    );
    threads.sort(
      (left, right) =>
        new Date(right.updatedAt).getTime() -
        new Date(left.updatedAt).getTime(),
    );
    return threads;
  }
}

/** Mirror `@assistant-ui/react-pi`'s `getPiSessionDirectory` rule. */
export function sessionDirectory(cwd: string, agentDir: string) {
  const resolved = SessionManager.inMemory(cwd).getCwd();
  const name = `--${resolved.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
  return join(agentDir, "sessions", name);
}

async function legacySessionInfos(
  sessionRoot: string,
  canonicalDir: string,
  cwd: string,
) {
  const folders = await readdir(sessionRoot, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  const canonical = resolve(canonicalDir);
  const extras = folders.filter(
    (folder) =>
      folder.isDirectory() &&
      resolve(join(sessionRoot, folder.name)) !== canonical,
  );
  if (!extras.length) return [];
  const listed = await Promise.all(
    extras.map((folder) =>
      SessionManager.listAll(join(sessionRoot, folder.name)).catch(
        () => [] as SessionInfo[],
      ),
    ),
  );
  const target = resolve(SessionManager.inMemory(cwd).getCwd());
  return listed
    .flat()
    .filter(
      (info) =>
        !info.cwd ||
        resolve(SessionManager.inMemory(info.cwd).getCwd()) === target,
    );
}

function mapSessionInfo(info: SessionInfo, workspaceId: string): CatalogThread {
  const title =
    info.name?.trim() ||
    info.firstMessage.slice(0, 60).trim() ||
    basename(info.path);
  return {
    id: info.id,
    workspaceId,
    status: "idle",
    archived: false,
    title,
    messageCount: info.messageCount,
    createdAt: info.created.toISOString(),
    updatedAt: info.modified.toISOString(),
    sessionFile: info.path,
    ...(info.cwd ? { workspacePath: info.cwd } : {}),
    ...(info.parentSessionPath
      ? { parentSessionPath: info.parentSessionPath }
      : {}),
  };
}
