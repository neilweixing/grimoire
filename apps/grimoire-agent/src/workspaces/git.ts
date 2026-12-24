import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import type {
  WorkspaceGit,
  WorkspaceGitDiff,
  WorkspaceGitDiffScope,
  WorkspaceGitFile,
  WorkspaceGitFileStatus,
  WorkspaceGitFolderStatus,
  WorkspaceGitStatus,
} from "@grimoire/core";
import { canonicalPath } from "../execution/sandbox.js";
import { PolicyError } from "../execution/policy-error.js";

const execFileAsync = promisify(execFile);

const MAX_STATUS_FILES = 500;
const MAX_UNTRACKED_STAT_FILES = 200;
const MAX_UNTRACKED_DIFF_BYTES = 256 * 1024;
const MAX_TRACKED_DIFF_BYTES = 512 * 1024;
const BINARY_PROBE_BYTES = 8192;

function toPosix(value: string): string {
  return value.replaceAll("\\", "/");
}

function gitEnv(): NodeJS.ProcessEnv {
  // Inherited Git overrides must not select another project's repository,
  // and optional locks stay off so read-only queries do not contend with commits.
  return {
    ...process.env,
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
    GIT_COMMON_DIR: undefined,
    GIT_OPTIONAL_LOCKS: "0",
  };
}

async function runGit(
  cwd: string,
  args: string[],
  options: { timeout?: number; maxBuffer?: number } = {},
): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    timeout: options.timeout ?? 4000,
    maxBuffer: options.maxBuffer ?? 4 * 1024 * 1024,
    windowsHide: true,
    env: gitEnv(),
  });
  return stdout;
}

function emptyStatus(): WorkspaceGitStatus {
  return {
    isRepo: false,
    branch: null,
    truncated: false,
    summary: { files: 0, additions: 0, deletions: 0 },
    files: [],
    folders: [],
  };
}

function folderBasename(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, "");
  if (!normalized) return folderPath;
  const parts = normalized.split(/[\\/]/);
  return parts.at(-1) || folderPath;
}

function folderDisplayNames(paths: readonly string[]): Map<string, string> {
  const splitParts = (folderPath: string) =>
    folderPath
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .filter(Boolean);
  const entries = paths.map((folderPath) => ({
    folderPath,
    parts: splitParts(folderPath),
    depth: 1,
  }));
  const labelOf = (entry: (typeof entries)[number]) =>
    entry.parts.length
      ? entry.parts.slice(-entry.depth).join("/")
      : entry.folderPath;

  while (true) {
    const groups = new Map<string, (typeof entries)[number][]>();
    for (const entry of entries) {
      const label = labelOf(entry);
      const list = groups.get(label);
      if (list) list.push(entry);
      else groups.set(label, [entry]);
    }
    let expanded = false;
    for (const list of groups.values()) {
      if (list.length <= 1) continue;
      for (const entry of list) {
        if (entry.depth < entry.parts.length) {
          entry.depth += 1;
          expanded = true;
        }
      }
    }
    if (!expanded) break;
  }

  return new Map(entries.map((entry) => [entry.folderPath, labelOf(entry)]));
}

function isInside(root: string, target: string): boolean {
  const local = relative(root, target);
  return local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local);
}

async function hasGitHead(cwd: string): Promise<boolean> {
  try {
    await runGit(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"], {
      timeout: 2000,
      maxBuffer: 64 * 1024,
    });
    return true;
  } catch {
    return false;
  }
}

async function repoPrefix(workspacePath: string): Promise<string> {
  const topRaw = (
    await runGit(workspacePath, ["rev-parse", "--show-toplevel"], {
      timeout: 2000,
      maxBuffer: 64 * 1024,
    })
  ).trim();
  const top = realpathSync(topRaw);
  const rel = toPosix(relative(top, workspacePath));
  if (!rel || rel === ".") return "";
  return rel.endsWith("/") ? rel : `${rel}/`;
}

function stripPrefix(filePath: string, prefix: string): string | null {
  const normalized = toPosix(filePath);
  if (!prefix) return normalized;
  if (!normalized.startsWith(prefix)) return null;
  return normalized.slice(prefix.length);
}

function mapPorcelainStatus(
  xy: string,
  kind: "1" | "2" | "u",
): { status: WorkspaceGitFileStatus; staged: boolean; unstaged: boolean } {
  if (kind === "u") {
    return { status: "unmerged", staged: true, unstaged: true };
  }
  const x = xy[0] ?? ".";
  const y = xy[1] ?? ".";
  const staged = x !== ".";
  const unstaged = y !== ".";
  if (kind === "2" || x === "R" || y === "R" || x === "C" || y === "C") {
    return { status: "renamed", staged, unstaged };
  }
  if (x === "D" || y === "D") {
    return { status: "deleted", staged, unstaged };
  }
  if (x === "A" || y === "A") {
    return { status: "added", staged, unstaged };
  }
  return { status: "modified", staged, unstaged };
}

type NumstatEntry = {
  additions: number | null;
  deletions: number | null;
  binary: boolean;
};

function parseNumstatZ(output: string): Map<string, NumstatEntry> {
  const stats = new Map<string, NumstatEntry>();
  const tokens = output.split("\0");
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    index += 1;
    if (!token) continue;
    const firstTab = token.indexOf("\t");
    if (firstTab === -1) continue;
    const secondTab = token.indexOf("\t", firstTab + 1);
    if (secondTab === -1) continue;
    const addRaw = token.slice(0, firstTab);
    const delRaw = token.slice(firstTab + 1, secondTab);
    let filePath = token.slice(secondTab + 1);
    if (!filePath) {
      // Rename entries in `git diff --numstat -z` emit `add\tdel\t\0oldPath\0newPath\0`.
      const _oldPath = tokens[index];
      const newPath = tokens[index + 1];
      index += 2;
      if (!newPath) continue;
      filePath = newPath;
    }
    const binary = addRaw === "-" || delRaw === "-";
    const additions = binary ? null : Number.parseInt(addRaw, 10);
    const deletions = binary ? null : Number.parseInt(delRaw, 10);
    stats.set(toPosix(filePath), {
      additions:
        additions !== null && Number.isFinite(additions) ? additions : null,
      deletions:
        deletions !== null && Number.isFinite(deletions) ? deletions : null,
      binary,
    });
  }
  return stats;
}

async function probeFile(absolutePath: string): Promise<{
  binary: boolean;
  size: number;
  regular: boolean;
}> {
  const info = await lstat(absolutePath);
  if (!info.isFile()) return { binary: false, size: 0, regular: false };
  const handle = await open(absolutePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(
      Math.min(info.size, BINARY_PROBE_BYTES) || 1,
    );
    const { bytesRead } = await handle.read(
      buffer,
      0,
      Math.min(info.size, BINARY_PROBE_BYTES),
      0,
    );
    for (let i = 0; i < bytesRead; i++) {
      if (buffer[i] === 0)
        return { binary: true, size: info.size, regular: true };
    }
    return { binary: false, size: info.size, regular: true };
  } finally {
    await handle.close();
  }
}

function countLines(text: string): number {
  if (!text) return 0;
  const parts = text.split(/\r?\n/);
  if (parts.at(-1) === "") parts.pop();
  return parts.length;
}

function buildUntrackedPatch(relPath: string, text: string): string {
  const normalized = text.replaceAll("\r\n", "\n");
  const lines = normalized.split("\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  if (hasTrailingNewline) lines.pop();
  if (lines.length === 0) {
    return [
      `diff --git a/${relPath} b/${relPath}`,
      "new file mode 100644",
      "--- /dev/null",
      `+++ b/${relPath}`,
    ].join("\n");
  }
  const body = lines.map((line) => `+${line}`);
  if (!hasTrailingNewline) body.push("\\ No newline at end of file");
  return [
    `diff --git a/${relPath} b/${relPath}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...body,
  ].join("\n");
}

function parsePorcelainV2(
  output: string,
  prefix: string,
): {
  branch: string | null;
  entries: Array<{
    path: string;
    oldPath?: string;
    status: WorkspaceGitFileStatus;
    staged: boolean;
    unstaged: boolean;
  }>;
} {
  let branch: string | null = null;
  const entries: Array<{
    path: string;
    oldPath?: string;
    status: WorkspaceGitFileStatus;
    staged: boolean;
    unstaged: boolean;
  }> = [];
  const tokens = output.split("\0");
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    index += 1;
    if (!token) continue;
    if (token.startsWith("# branch.head ")) {
      const value = token.slice("# branch.head ".length).trim();
      branch = value && value !== "(detached)" ? value : null;
      continue;
    }
    if (token.startsWith("# ")) continue;
    if (token.startsWith("? ")) {
      const rawPath = token.slice(2);
      const relPath = stripPrefix(rawPath, prefix);
      if (!relPath) continue;
      entries.push({
        path: relPath,
        status: "untracked",
        staged: false,
        unstaged: true,
      });
      continue;
    }
    if (token.startsWith("1 ")) {
      const parts = token.split(" ");
      if (parts.length < 9) continue;
      const xy = parts[1]!;
      const rawPath = parts.slice(8).join(" ");
      const relPath = stripPrefix(rawPath, prefix);
      if (!relPath) continue;
      entries.push({ path: relPath, ...mapPorcelainStatus(xy, "1") });
      continue;
    }
    if (token.startsWith("2 ")) {
      const parts = token.split(" ");
      const origRaw = tokens[index] ?? "";
      index += 1;
      if (parts.length < 10) continue;
      const xy = parts[1]!;
      const rawPath = parts.slice(9).join(" ");
      const relPath = stripPrefix(rawPath, prefix);
      if (!relPath) continue;
      const oldPath = origRaw
        ? (stripPrefix(origRaw, prefix) ?? toPosix(origRaw))
        : undefined;
      entries.push({
        path: relPath,
        ...(oldPath && oldPath !== relPath ? { oldPath } : {}),
        ...mapPorcelainStatus(xy, "2"),
      });
      continue;
    }
    if (token.startsWith("u ")) {
      const parts = token.split(" ");
      if (parts.length < 11) continue;
      const xy = parts[1]!;
      const rawPath = parts.slice(10).join(" ");
      const relPath = stripPrefix(rawPath, prefix);
      if (!relPath) continue;
      entries.push({ path: relPath, ...mapPorcelainStatus(xy, "u") });
    }
  }
  return { branch, entries };
}

export async function readWorkspaceGitBranch(
  workspacePath: string,
): Promise<WorkspaceGit> {
  try {
    if (realpathSync(workspacePath) !== workspacePath) return { branch: null };
    const stdout = await runGit(
      workspacePath,
      ["symbolic-ref", "--quiet", "--short", "HEAD"],
      { timeout: 2000, maxBuffer: 64 * 1024 },
    );
    return { branch: stdout.trim() || null };
  } catch {
    return { branch: null };
  }
}

export async function readWorkspaceGitStatus(
  workspacePath: string,
): Promise<WorkspaceGitStatus> {
  try {
    if (realpathSync(workspacePath) !== workspacePath) return emptyStatus();
  } catch {
    return emptyStatus();
  }
  let prefix: string;
  let porcelain: string;
  try {
    prefix = await repoPrefix(workspacePath);
    porcelain = await runGit(workspacePath, [
      "status",
      "--porcelain=v2",
      "-z",
      "--branch",
      "--untracked-files=all",
      "--",
      ".",
    ]);
  } catch {
    return emptyStatus();
  }

  const parsed = parsePorcelainV2(porcelain, prefix);
  const headExists = await hasGitHead(workspacePath);
  const numstat = new Map<string, NumstatEntry>();
  try {
    if (headExists) {
      const diffStats = await runGit(workspacePath, [
        "diff",
        "--numstat",
        "-z",
        "-M",
        "--relative",
        "HEAD",
        "--",
        ".",
      ]);
      for (const [k, v] of parseNumstatZ(diffStats)) numstat.set(k, v);
    } else {
      const cachedStats = await runGit(workspacePath, [
        "diff",
        "--numstat",
        "-z",
        "-M",
        "--relative",
        "--cached",
        "--",
        ".",
      ]);
      for (const [k, v] of parseNumstatZ(cachedStats)) numstat.set(k, v);
      const workingStats = await runGit(workspacePath, [
        "diff",
        "--numstat",
        "-z",
        "-M",
        "--relative",
        "--",
        ".",
      ]);
      for (const [k, v] of parseNumstatZ(workingStats)) {
        const existing = numstat.get(k);
        if (!existing) {
          numstat.set(k, v);
        } else if (existing.binary || v.binary) {
          numstat.set(k, { additions: null, deletions: null, binary: true });
        } else {
          numstat.set(k, {
            additions: (existing.additions ?? 0) + (v.additions ?? 0),
            deletions: (existing.deletions ?? 0) + (v.deletions ?? 0),
            binary: false,
          });
        }
      }
    }
  } catch {
    // Keep status list usable even if numstat fails on unusual repo states.
  }

  const totalFiles = parsed.entries.length;
  const truncated = totalFiles > MAX_STATUS_FILES;
  const limited = parsed.entries.slice(0, MAX_STATUS_FILES);
  const files: WorkspaceGitFile[] = [];
  let untrackedMeasured = 0;
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const entry of limited) {
    if (entry.status === "untracked") {
      let additions: number | null = null;
      let binary = false;
      if (untrackedMeasured < MAX_UNTRACKED_STAT_FILES) {
        untrackedMeasured += 1;
        try {
          const full = join(workspacePath, entry.path);
          const probed = await probeFile(full);
          if (probed.regular) {
            binary = probed.binary;
            if (!binary && probed.size <= MAX_UNTRACKED_DIFF_BYTES) {
              additions = countLines(await readFile(full, "utf8"));
            }
          }
        } catch {
          // Ignore unreadable transient files.
        }
      }
      if (additions !== null) totalAdditions += additions;
      files.push({
        ...entry,
        additions,
        deletions: binary ? null : 0,
        binary,
      });
      continue;
    }
    const stat = numstat.get(entry.path);
    const additions = stat?.additions ?? null;
    const deletions = stat?.deletions ?? null;
    const binary = stat?.binary ?? false;
    if (additions !== null) totalAdditions += additions;
    if (deletions !== null) totalDeletions += deletions;
    files.push({
      ...entry,
      additions,
      deletions,
      binary,
    });
  }

  return {
    isRepo: true,
    branch: parsed.branch,
    truncated,
    summary: {
      files: totalFiles,
      additions: totalAdditions,
      deletions: totalDeletions,
    },
    files,
    folders: [],
  };
}

export async function readWorkspaceMultiGitStatus(
  folderPaths: readonly string[],
): Promise<WorkspaceGitStatus> {
  if (!folderPaths.length) return emptyStatus();
  const labels = folderDisplayNames(folderPaths);
  const statuses = await Promise.all(
    folderPaths.map((folderPath) => readWorkspaceGitStatus(folderPath)),
  );
  const folders: WorkspaceGitFolderStatus[] = folderPaths.map(
    (folderPath, index) => {
      const status = statuses[index]!;
      return {
        folder: folderPath,
        name: labels.get(folderPath) ?? folderBasename(folderPath),
        isRepo: status.isRepo,
        branch: status.branch,
        truncated: status.truncated,
        summary: status.summary,
        files: status.files,
      };
    },
  );
  const primary = statuses[0]!;
  // Top-level branch/files remain scoped to the primary folder for single-folder
  // callers, while summary aggregates across all entries in folders.
  return {
    isRepo: folders.some((entry) => entry.isRepo),
    branch: primary.branch,
    truncated: folders.some((entry) => entry.truncated),
    summary: folders.reduce(
      (acc, entry) => ({
        files: acc.files + entry.summary.files,
        additions: acc.additions + entry.summary.additions,
        deletions: acc.deletions + entry.summary.deletions,
      }),
      { files: 0, additions: 0, deletions: 0 },
    ),
    files: primary.files,
    folders,
  };
}

export async function readWorkspaceGitDiff(
  workspacePath: string,
  requestedPath: string,
  scope: WorkspaceGitDiffScope = "all",
): Promise<WorkspaceGitDiff> {
  if (
    !requestedPath ||
    requestedPath.includes("\0") ||
    isAbsolute(requestedPath)
  ) {
    throw new PolicyError("Invalid workspace file path.");
  }
  const normalized = toPosix(requestedPath).replace(/^\.\//, "");
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  ) {
    throw new PolicyError("Path must stay inside the workspace.");
  }
  let realRoot: string;
  try {
    realRoot = realpathSync(workspacePath);
    if (realRoot !== workspacePath) {
      throw new PolicyError("The workspace folder is unavailable.");
    }
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    throw new PolicyError("The workspace folder is unavailable.");
  }
  const resolvedTarget = await canonicalPath(realRoot, normalized);
  if (!isInside(realRoot, resolvedTarget)) {
    throw new PolicyError("Path must stay inside the workspace.");
  }

  let prefix: string;
  let statusOutput: string;
  try {
    prefix = await repoPrefix(realRoot);
    statusOutput = await runGit(realRoot, [
      "status",
      "--porcelain=v2",
      "-z",
      "--untracked-files=all",
      "--",
      normalized,
    ]);
  } catch {
    throw new PolicyError("Git repository is unavailable.");
  }

  const parsed = parsePorcelainV2(statusOutput, prefix);
  const matched =
    parsed.entries.find((entry) => entry.path === normalized) ??
    parsed.entries[0];
  const status: WorkspaceGitFileStatus = matched?.status ?? "modified";
  const oldPath = matched?.oldPath;

  if (status === "untracked") {
    if (scope === "staged") {
      return {
        path: normalized,
        status,
        scope,
        patch: "",
        binary: false,
        tooLarge: false,
        truncated: false,
      };
    }
    let probed;
    try {
      probed = await probeFile(resolvedTarget);
    } catch {
      return {
        path: normalized,
        status,
        scope,
        patch: "",
        binary: false,
        tooLarge: false,
        truncated: false,
      };
    }
    if (!probed.regular) {
      throw new PolicyError("Special files are not allowed.");
    }
    if (probed.binary) {
      return {
        path: normalized,
        status,
        scope,
        patch: "",
        binary: true,
        tooLarge: false,
        truncated: false,
      };
    }
    if (probed.size > MAX_UNTRACKED_DIFF_BYTES) {
      return {
        path: normalized,
        status,
        scope,
        patch: "",
        binary: false,
        tooLarge: true,
        truncated: false,
      };
    }
    const text = await readFile(resolvedTarget, "utf8");
    return {
      path: normalized,
      status,
      scope,
      patch: buildUntrackedPatch(normalized, text),
      binary: false,
      tooLarge: false,
      truncated: false,
    };
  }

  const headExists = await hasGitHead(realRoot);
  const pathArgs =
    oldPath && oldPath !== normalized ? [oldPath, normalized] : [normalized];
  const baseArgs = ["diff", "--no-ext-diff", "--no-color", "--relative", "-M"];
  let diffArgs: string[];
  if (scope === "staged") {
    diffArgs = [...baseArgs, "--cached", "--", ...pathArgs];
  } else if (scope === "unstaged") {
    diffArgs = [...baseArgs, "--", ...pathArgs];
  } else if (headExists) {
    diffArgs = [...baseArgs, "HEAD", "--", ...pathArgs];
  } else {
    diffArgs = [...baseArgs, "--cached", "--", ...pathArgs];
  }

  let patch = "";
  try {
    patch = await runGit(realRoot, diffArgs, {
      timeout: 5000,
      maxBuffer: MAX_TRACKED_DIFF_BYTES + 64 * 1024,
    });
    if (!patch && scope === "all" && !headExists) {
      patch = await runGit(realRoot, [...baseArgs, "--", ...pathArgs], {
        timeout: 5000,
        maxBuffer: MAX_TRACKED_DIFF_BYTES + 64 * 1024,
      });
    }
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
    ) {
      return {
        path: normalized,
        ...(oldPath ? { oldPath } : {}),
        status,
        scope,
        patch: "",
        binary: false,
        tooLarge: true,
        truncated: false,
      };
    }
    throw new PolicyError("Unable to read Git diff.");
  }

  if (Buffer.byteLength(patch, "utf8") > MAX_TRACKED_DIFF_BYTES) {
    return {
      path: normalized,
      ...(oldPath ? { oldPath } : {}),
      status,
      scope,
      patch: "",
      binary: false,
      tooLarge: true,
      truncated: false,
    };
  }

  const binary =
    /(?:^|\n)Binary files .* differ(?:\n|$)/.test(patch) ||
    /(?:^|\n)GIT binary patch(?:\n|$)/.test(patch);

  return {
    path: normalized,
    ...(oldPath ? { oldPath } : {}),
    status,
    scope,
    patch: binary ? "" : patch,
    binary,
    tooLarge: false,
    truncated: false,
  };
}
