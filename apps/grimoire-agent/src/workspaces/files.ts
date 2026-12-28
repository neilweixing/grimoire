import { realpathSync } from "node:fs";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import type {
  WorkspaceFileContent,
  WorkspaceFileEntry,
  WorkspaceFileSearch,
  WorkspaceFileTree,
} from "@grimoire/core";
import { canonicalPath } from "../execution/sandbox.js";
import { PolicyError } from "../execution/policy-error.js";

const MAX_TREE_ENTRIES = 1000;
const MAX_SEARCH_ENTRIES = 200;
const MAX_SEARCH_VISITED = 15_000;
const MAX_TEXT_FILE_BYTES = 1024 * 1024;
const MAX_RAW_FILE_BYTES = 20 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;

const HIDDEN_TREE_DIRS = new Set([".git"]);
const IGNORED_SEARCH_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "out",
  "coverage",
  ".turbo",
  ".cache",
  "target",
  "__pycache__",
  ".venv",
  "vendor",
]);

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

const MARKDOWN_EXTS = new Set([".md", ".mdx", ".markdown"]);

const LANGUAGE_BY_EXT: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "jsx",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".json": "json",
  ".jsonc": "jsonc",
  ".css": "css",
  ".scss": "scss",
  ".html": "html",
  ".xml": "xml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".py": "python",
  ".rs": "rust",
  ".go": "go",
  ".java": "java",
  ".kt": "kotlin",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".hpp": "cpp",
  ".cs": "csharp",
  ".rb": "ruby",
  ".php": "php",
  ".sql": "sql",
  ".graphql": "graphql",
  ".vue": "vue",
  ".svelte": "svelte",
  ".swift": "swift",
  ".lua": "lua",
  ".ini": "ini",
  ".diff": "diff",
  ".patch": "diff",
  ".txt": "text",
  ".md": "markdown",
  ".mdx": "mdx",
  ".markdown": "markdown",
};

export class FileNotFoundError extends Error {
  constructor(message = "File not found.") {
    super(message);
    this.name = "FileNotFoundError";
  }
}

export class FileTooLargeError extends Error {
  constructor(message = "File is too large to preview.") {
    super(message);
    this.name = "FileTooLargeError";
  }
}

export class UnsupportedPreviewTypeError extends Error {
  constructor(message = "This file type cannot be served as a raw preview.") {
    super(message);
    this.name = "UnsupportedPreviewTypeError";
  }
}

function toPosix(value: string): string {
  return value.replaceAll("\\", "/");
}

function isInside(root: string, target: string): boolean {
  const local = relative(root, target);
  return local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local);
}

function resolveWorkspaceRoot(workspacePath: string): string {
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
  return realRoot;
}

function normalizeRelativePath(
  requestedPath: string,
  options: { allowEmpty: boolean },
): string {
  if (requestedPath.includes("\0") || isAbsolute(requestedPath)) {
    throw new PolicyError("Invalid workspace file path.");
  }
  const normalized = toPosix(requestedPath)
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  if (normalized.startsWith("/")) {
    throw new PolicyError("Invalid workspace file path.");
  }
  if (!normalized || normalized === ".") {
    if (options.allowEmpty) return "";
    throw new PolicyError("Invalid workspace file path.");
  }
  if (
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.endsWith("/..")
  ) {
    throw new PolicyError("Path must stay inside the workspace.");
  }
  return normalized;
}

async function resolveTargetInsideRoot(
  realRoot: string,
  normalizedPath: string,
): Promise<string> {
  const resolved = normalizedPath
    ? await canonicalPath(realRoot, normalizedPath)
    : realRoot;
  if (!isInside(realRoot, resolved)) {
    throw new PolicyError("Path must stay inside the workspace.");
  }
  return resolved;
}

function hasBinaryBytes(buffer: Uint8Array): boolean {
  const limit = Math.min(buffer.length, BINARY_PROBE_BYTES);
  for (let index = 0; index < limit; index++) {
    if (buffer[index] === 0) return true;
  }
  return false;
}

async function probeBinaryFile(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(BINARY_PROBE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, BINARY_PROBE_BYTES, 0);
    return hasBinaryBytes(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

export function inferLanguage(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile" || lower.startsWith("dockerfile."))
    return "dockerfile";
  if (lower === "makefile") return "makefile";
  if (lower === ".env" || lower.startsWith(".env.")) return "dotenv";
  if (lower === ".gitignore" || lower === ".dockerignore") return "ignore";
  const ext = extname(lower);
  return Object.hasOwn(LANGUAGE_BY_EXT, ext) ? LANGUAGE_BY_EXT[ext]! : null;
}

function compareEntries(a: WorkspaceFileEntry, b: WorkspaceFileEntry): number {
  if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function rawMimeForFile(fileName: string): string | null {
  const ext = extname(fileName).toLowerCase();
  if (ext === ".pdf") return "application/pdf";
  return Object.hasOwn(IMAGE_MIME_BY_EXT, ext) ? IMAGE_MIME_BY_EXT[ext]! : null;
}

export async function readWorkspaceFileTree(
  workspacePath: string,
  requestedPath = "",
): Promise<WorkspaceFileTree> {
  const realRoot = resolveWorkspaceRoot(workspacePath);
  const normalized = normalizeRelativePath(requestedPath, { allowEmpty: true });
  const targetDir = await resolveTargetInsideRoot(realRoot, normalized);

  let targetStat;
  try {
    targetStat = await stat(targetDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new FileNotFoundError("Directory not found.");
    }
    throw new PolicyError("Directory not found or unavailable.");
  }
  if (!targetStat.isDirectory()) {
    throw new PolicyError("Directory not found or unavailable.");
  }

  let dirents;
  try {
    dirents = await readdir(targetDir, { withFileTypes: true });
  } catch {
    throw new PolicyError("Directory not found or unavailable.");
  }

  const rawEntries: Array<{
    entry: WorkspaceFileEntry;
    fullPath: string;
    needsStat: boolean;
  }> = [];
  for (const dirent of dirents) {
    if (HIDDEN_TREE_DIRS.has(dirent.name)) continue;
    const entryFullPath = join(targetDir, dirent.name);
    let isDirectory = dirent.isDirectory();
    let isFile = dirent.isFile();
    let size: number | null = null;
    let needsStat = false;

    if (dirent.isSymbolicLink()) {
      let resolvedLink: string;
      try {
        resolvedLink = await realpath(entryFullPath);
      } catch {
        continue;
      }
      if (!isInside(realRoot, resolvedLink)) continue;
      try {
        const linkStat = await stat(resolvedLink);
        isDirectory = linkStat.isDirectory();
        isFile = linkStat.isFile();
        if (isFile) size = linkStat.size;
      } catch {
        continue;
      }
    } else if (isFile) {
      needsStat = true;
    }

    if (!isDirectory && !isFile) continue;
    const relPath = normalized ? `${normalized}/${dirent.name}` : dirent.name;
    rawEntries.push({
      entry: {
        name: dirent.name,
        path: relPath,
        type: isDirectory ? "directory" : "file",
        size: isFile ? size : null,
      },
      fullPath: entryFullPath,
      needsStat,
    });
  }

  rawEntries.sort((a, b) => compareEntries(a.entry, b.entry));
  const truncated = rawEntries.length > MAX_TREE_ENTRIES;
  const selected = truncated
    ? rawEntries.slice(0, MAX_TREE_ENTRIES)
    : rawEntries;

  await Promise.all(
    selected.map(async (item) => {
      if (!item.needsStat) return;
      try {
        item.entry.size = (await stat(item.fullPath)).size;
      } catch {
        item.entry.size = null;
      }
    }),
  );

  return {
    folder: realRoot,
    path: normalized,
    entries: selected.map((item) => item.entry),
    truncated,
  };
}

export async function searchWorkspaceFiles(
  workspacePath: string,
  query: string,
): Promise<WorkspaceFileSearch> {
  const realRoot = resolveWorkspaceRoot(workspacePath);
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return { folder: realRoot, query, entries: [], truncated: false };
  }

  const results: WorkspaceFileEntry[] = [];
  const queue: string[] = [""];
  let visited = 0;
  let truncated = false;

  while (queue.length > 0) {
    const currentRel = queue.shift()!;
    const currentDir = currentRel ? join(realRoot, currentRel) : realRoot;
    let dirents;
    try {
      dirents = await readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of dirents) {
      visited++;
      if (visited > MAX_SEARCH_VISITED) {
        truncated = true;
        break;
      }
      // Skip symlinks during recursive search to prevent cycles and escaping root.
      if (dirent.isSymbolicLink()) continue;
      if (dirent.isDirectory() && IGNORED_SEARCH_DIRS.has(dirent.name)) {
        continue;
      }
      const relPath = currentRel ? `${currentRel}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        queue.push(relPath);
        continue;
      }
      if (!dirent.isFile()) continue;
      if (!relPath.toLowerCase().includes(needle)) continue;

      let size: number | null = null;
      try {
        size = (await stat(join(currentDir, dirent.name))).size;
      } catch {
        size = null;
      }
      results.push({
        name: dirent.name,
        path: relPath,
        type: "file",
        size,
      });
      if (results.length >= MAX_SEARCH_ENTRIES) {
        truncated = true;
        break;
      }
    }
    if (truncated) break;
  }

  const rankOf = (entry: WorkspaceFileEntry): number => {
    const nameLower = entry.name.toLowerCase();
    if (nameLower.startsWith(needle)) return 0;
    if (nameLower.includes(needle)) return 1;
    return 2;
  };
  results.sort((a, b) => {
    const rankDiff = rankOf(a) - rankOf(b);
    if (rankDiff !== 0) return rankDiff;
    return a.path.localeCompare(b.path, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });

  return {
    folder: realRoot,
    query,
    entries: results,
    truncated,
  };
}

export async function readWorkspaceFileContent(
  workspacePath: string,
  requestedPath: string,
): Promise<WorkspaceFileContent> {
  const realRoot = resolveWorkspaceRoot(workspacePath);
  const normalized = normalizeRelativePath(requestedPath, {
    allowEmpty: false,
  });
  const resolved = await resolveTargetInsideRoot(realRoot, normalized);

  let fileStat;
  try {
    fileStat = await stat(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new FileNotFoundError();
    }
    throw new PolicyError("File is unavailable.");
  }
  if (!fileStat.isFile()) {
    throw new PolicyError("Target path is not a file.");
  }

  const name = basename(normalized);
  const ext = extname(name).toLowerCase();
  const size = fileStat.size;

  if (ext === ".pdf") {
    return {
      folder: realRoot,
      path: normalized,
      name,
      kind: "pdf",
      mimeType: "application/pdf",
      language: null,
      size,
      content: null,
      tooLarge: size > MAX_RAW_FILE_BYTES,
      truncated: false,
    };
  }

  if (Object.hasOwn(IMAGE_MIME_BY_EXT, ext)) {
    return {
      folder: realRoot,
      path: normalized,
      name,
      kind: "image",
      mimeType: IMAGE_MIME_BY_EXT[ext]!,
      language: null,
      size,
      content: null,
      tooLarge: size > MAX_RAW_FILE_BYTES,
      truncated: false,
    };
  }

  const isMarkdown = MARKDOWN_EXTS.has(ext);
  const language = inferLanguage(name);

  if (size > MAX_TEXT_FILE_BYTES) {
    let binary = false;
    try {
      binary = await probeBinaryFile(resolved);
    } catch {
      binary = false;
    }
    if (binary) {
      return {
        folder: realRoot,
        path: normalized,
        name,
        kind: "binary",
        mimeType: "application/octet-stream",
        language: null,
        size,
        content: null,
        tooLarge: false,
        truncated: false,
      };
    }
    return {
      folder: realRoot,
      path: normalized,
      name,
      kind: isMarkdown ? "markdown" : "text",
      mimeType: isMarkdown ? "text/markdown" : "text/plain",
      language,
      size,
      content: null,
      tooLarge: true,
      truncated: false,
    };
  }

  const buffer = await readFile(resolved);
  if (hasBinaryBytes(buffer)) {
    return {
      folder: realRoot,
      path: normalized,
      name,
      kind: "binary",
      mimeType: "application/octet-stream",
      language: null,
      size,
      content: null,
      tooLarge: false,
      truncated: false,
    };
  }

  return {
    folder: realRoot,
    path: normalized,
    name,
    kind: isMarkdown ? "markdown" : "text",
    mimeType: isMarkdown ? "text/markdown" : "text/plain",
    language,
    size,
    content: buffer.toString("utf8"),
    tooLarge: false,
    truncated: false,
  };
}

export async function readWorkspaceRawFile(
  workspacePath: string,
  requestedPath: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; mimeType: string; name: string }> {
  const realRoot = resolveWorkspaceRoot(workspacePath);
  const normalized = normalizeRelativePath(requestedPath, {
    allowEmpty: false,
  });
  const resolved = await resolveTargetInsideRoot(realRoot, normalized);

  let fileStat;
  try {
    fileStat = await stat(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new FileNotFoundError();
    }
    throw new PolicyError("File is unavailable.");
  }
  if (!fileStat.isFile()) {
    throw new PolicyError("Target path is not a file.");
  }

  const name = basename(normalized);
  const mimeType = rawMimeForFile(name);
  if (!mimeType) {
    throw new UnsupportedPreviewTypeError();
  }
  if (fileStat.size > MAX_RAW_FILE_BYTES) {
    throw new FileTooLargeError();
  }

  const buffer = await readFile(resolved);
  return {
    bytes: Uint8Array.from(buffer),
    mimeType,
    name,
  };
}
