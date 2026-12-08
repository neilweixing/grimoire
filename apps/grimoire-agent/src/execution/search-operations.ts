import { access, lstat, open, readdir, readFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { Type, type Static } from "typebox";
import {
  createFindToolDefinition,
  type FindToolOptions,
  type GrepToolDetails,
} from "@earendil-works/pi-coding-agent";
import type { HostedTool } from "./permissions.js";

const DEFAULT_GREP_LIMIT = 100;
const DEFAULT_MAX_BYTES = 50 * 1024;
const GREP_MAX_LINE_LENGTH = 500;
const MAX_GREP_FILE_BYTES = 8 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;
const DEFAULT_IGNORED_DIRS = new Set([".git", "node_modules"]);

const grepSchema = Type.Object({
  pattern: Type.String({
    description: "Search pattern (regex or literal string)",
  }),
  path: Type.Optional(
    Type.String({
      description: "Directory or file to search (default: current directory)",
    }),
  ),
  glob: Type.Optional(
    Type.String({
      description:
        "Filter files by glob pattern relative to path, e.g. 'src/**/*.ts'. Without '/', e.g. '*.ts', it matches file names at any depth",
    }),
  ),
  ignoreCase: Type.Optional(
    Type.Boolean({ description: "Case-insensitive search (default: false)" }),
  ),
  literal: Type.Optional(
    Type.Boolean({
      description:
        "Treat pattern as literal string instead of regex (default: false)",
    }),
  ),
  context: Type.Optional(
    Type.Number({
      description:
        "Number of lines to show before and after each match (default: 0)",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: "Maximum number of matches to return (default: 100)",
    }),
  ),
});

export type GrepArgs = Static<typeof grepSchema>;

function toPosix(value: string): string {
  return value.replaceAll("\\", "/");
}

function normalizePattern(pattern: string): string {
  const normalized = toPosix(pattern.trim());
  return normalized.replace(/^(!?)(?:\.\/)+/, "$1");
}

function escapeRegexChar(ch: string): string {
  return /[\\^$.*+?()[\]{}|/]/.test(ch) ? `\\${ch}` : ch;
}

function globToRegExpSource(glob: string): string {
  let out = "";
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 3;
          continue;
        }
        out += ".*";
        i += 2;
        continue;
      }
      out += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      out += "[^/]";
      i += 1;
      continue;
    }
    if (ch === "[") {
      const close = glob.indexOf("]", i + 1);
      if (close !== -1) {
        let body = glob.slice(i + 1, close);
        if (body.startsWith("!")) body = `^${body.slice(1)}`;
        out += `[${body}]`;
        i = close + 1;
        continue;
      }
    }
    if (ch === "{") {
      const close = glob.indexOf("}", i + 1);
      if (close !== -1) {
        const parts = glob
          .slice(i + 1, close)
          .split(",")
          .map((part) => globToRegExpSource(part));
        out += `(?:${parts.join("|")})`;
        i = close + 1;
        continue;
      }
    }
    out += escapeRegexChar(ch);
    i += 1;
  }
  return out;
}

export function compileGlobMatcher(
  rawPattern: string,
  options: { caseInsensitive?: boolean } = {},
): { negated: boolean; match: (relativePosixPath: string) => boolean } {
  const normalized = normalizePattern(rawPattern);
  const negated = normalized.startsWith("!");
  const body = (negated ? normalized.slice(1) : normalized).replace(/^\/+/, "");
  const hasSlash = body.includes("/");
  const flags = options.caseInsensitive ? "i" : "";
  const regex = new RegExp(`^${globToRegExpSource(body)}$`, flags);
  return {
    negated,
    match: (relativePosixPath: string) => {
      const clean = relativePosixPath.replace(/\/+$/, "");
      if (!hasSlash) {
        const name = clean.slice(clean.lastIndexOf("/") + 1);
        return regex.test(name);
      }
      return regex.test(clean);
    },
  };
}

type GitignoreRule = {
  baseDir: string;
  negated: boolean;
  directoryOnly: boolean;
  anchored: boolean;
  regex: RegExp;
};

function parseGitignore(content: string, baseDir: string): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trimEnd();
    if (!trimmed || trimmed.startsWith("#")) continue;
    let line = trimmed;
    let negated = false;
    if (line.startsWith("!")) {
      negated = true;
      line = line.slice(1);
    } else if (line.startsWith("\\#") || line.startsWith("\\!")) {
      line = line.slice(1);
    }
    if (!line) continue;
    const directoryOnly = line.endsWith("/");
    if (directoryOnly) line = line.slice(0, -1);
    if (!line) continue;
    const anchored = line.startsWith("/") || line.includes("/");
    const clean = line.replace(/^\/+/, "");
    const source = globToRegExpSource(clean);
    let regex: RegExp;
    try {
      regex = anchored
        ? new RegExp(`^${source}$`)
        : new RegExp(`(?:^|/)${source}$`);
    } catch {
      continue;
    }
    rules.push({ baseDir, negated, directoryOnly, anchored, regex });
  }
  return rules;
}

async function readGitignoreRules(dir: string): Promise<GitignoreRule[]> {
  try {
    const text = await readFile(join(dir, ".gitignore"), "utf8");
    return parseGitignore(text, dir);
  } catch {
    return [];
  }
}

async function loadAncestorGitignoreRules(
  startDir: string,
): Promise<GitignoreRule[]> {
  const dirs: string[] = [];
  let current = startDir;
  let foundGit = false;
  while (true) {
    dirs.unshift(current);
    try {
      await access(join(current, ".git"));
      foundGit = true;
      break;
    } catch {
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  const effectiveDirs = foundGit ? dirs : [startDir];
  const rules: GitignoreRule[] = [];
  for (const dir of effectiveDirs) {
    rules.push(...(await readGitignoreRules(dir)));
  }
  return rules;
}

function isIgnoredByRules(
  rules: readonly GitignoreRule[],
  absolutePath: string,
  isDirectory: boolean,
): boolean {
  let ignored = false;
  for (const rule of rules) {
    const rel = toPosix(relative(rule.baseDir, absolutePath));
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) continue;
    if (rule.directoryOnly && !isDirectory) {
      // Directory-only rules also exclude descendants via directory pruning,
      // so skip matching plain files directly.
      continue;
    }
    if (rule.regex.test(rel)) ignored = !rule.negated;
  }
  return ignored;
}

function compileIgnorePatterns(
  patterns: readonly string[],
): Array<(relPath: string) => boolean> {
  return patterns.map((pattern) => {
    const clean = toPosix(pattern)
      .replace(/^\*\*\//, "")
      .replace(/\/\*\*$/, "");
    const regex = new RegExp(`(?:^|/)${globToRegExpSource(clean)}(?:/|$)`);
    return (relPath: string) => regex.test(relPath);
  });
}

async function isBinaryFile(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(BINARY_PROBE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, BINARY_PROBE_BYTES, 0);
    for (let i = 0; i < bytesRead; i++) {
      if (buffer[i] === 0) return true;
    }
    return false;
  } finally {
    await handle.close();
  }
}

export async function findFilesInDirectory(
  searchPath: string,
  pattern: string,
  options: {
    ignore?: string[];
    limit: number;
    signal?: AbortSignal;
  },
): Promise<string[]> {
  const normalized = normalizePattern(pattern);
  const caseInsensitive = normalized === normalized.toLowerCase();
  const matcher = compileGlobMatcher(normalized, { caseInsensitive });
  const ignoreMatchers = compileIgnorePatterns(
    options.ignore ?? ["**/node_modules/**", "**/.git/**"],
  );
  const rootRules = await loadAncestorGitignoreRules(searchPath);
  const results: string[] = [];

  async function walk(
    dir: string,
    inheritedRules: readonly GitignoreRule[],
  ): Promise<void> {
    if (options.signal?.aborted) throw new Error("Operation aborted");
    if (results.length >= options.limit) return;
    const localRules =
      dir === searchPath
        ? inheritedRules
        : [...inheritedRules, ...(await readGitignoreRules(dir))];
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (options.signal?.aborted) throw new Error("Operation aborted");
      if (results.length >= options.limit) return;
      // Never follow symlinks during recursive walks to avoid loops or sandbox escapes.
      if (entry.isSymbolicLink()) continue;
      const isDir = entry.isDirectory();
      const isFile = entry.isFile();
      if (!isDir && !isFile) continue;
      if (isDir && DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      const relPosix = toPosix(relative(searchPath, fullPath));
      if (ignoreMatchers.some((test) => test(relPosix))) continue;
      if (isIgnoredByRules(localRules, fullPath, isDir)) continue;
      if (isDir) {
        if (!matcher.negated && matcher.match(relPosix)) {
          results.push(`${relPosix}/`);
          if (results.length >= options.limit) return;
        }
        await walk(fullPath, localRules);
      } else if (!matcher.negated && matcher.match(relPosix)) {
        results.push(relPosix);
      }
    }
  }

  await walk(searchPath, rootRules);
  return results;
}

function truncateGrepLine(line: string): {
  text: string;
  wasTruncated: boolean;
} {
  if (line.length <= GREP_MAX_LINE_LENGTH) {
    return { text: line, wasTruncated: false };
  }
  return {
    text: `${line.slice(0, GREP_MAX_LINE_LENGTH)}... [truncated]`,
    wasTruncated: true,
  };
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}KB`;
}

function formatGrepResult(state: {
  outputLines: string[];
  outputBytes: number;
  outputLineCount: number;
  matchCount: number;
  effectiveLimit: number;
  matchLimitReached: boolean;
  linesTruncated: boolean;
}): {
  content: [{ type: "text"; text: string }];
  details: GrepToolDetails | undefined;
} {
  if (state.matchCount === 0) {
    return {
      content: [{ type: "text", text: "No matches found" }],
      details: undefined,
    };
  }
  const keptLines: string[] = [];
  let bytes = 0;
  let byteTruncated = false;
  for (const line of state.outputLines) {
    const lineBytes =
      Buffer.byteLength(line, "utf8") + (keptLines.length ? 1 : 0);
    if (bytes + lineBytes > DEFAULT_MAX_BYTES) {
      byteTruncated = true;
      break;
    }
    keptLines.push(line);
    bytes += lineBytes;
  }
  let output = keptLines.join("\n");
  const details: GrepToolDetails = {};
  const notices: string[] = [];
  if (state.matchLimitReached) {
    notices.push(
      `${state.effectiveLimit} matches limit reached. Use limit=${state.effectiveLimit * 2} for more, or refine pattern`,
    );
    details.matchLimitReached = state.effectiveLimit;
  }
  if (byteTruncated || state.outputBytes - 1 > DEFAULT_MAX_BYTES) {
    notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
    details.truncation = {
      content: output,
      truncated: true,
      truncatedBy: "bytes",
      totalLines: state.outputLineCount,
      totalBytes: Math.max(bytes, state.outputBytes - 1),
      outputLines: keptLines.length,
      outputBytes: bytes,
      lastLinePartial: false,
      firstLineExceedsLimit: keptLines.length === 0,
      maxLines: Number.MAX_SAFE_INTEGER,
      maxBytes: DEFAULT_MAX_BYTES,
    };
  }
  if (state.linesTruncated) {
    notices.push(
      `Some lines truncated to ${GREP_MAX_LINE_LENGTH} chars. Use read tool to see full lines`,
    );
    details.linesTruncated = true;
  }
  if (notices.length > 0) output += `\n\n[${notices.join(". ")}]`;
  return {
    content: [{ type: "text", text: output }],
    details: Object.keys(details).length > 0 ? details : undefined,
  };
}

export async function findLocalRipgrep(
  envPath = process.env.PATH ?? "",
): Promise<string | undefined> {
  if (!envPath) return undefined;
  const binary = process.platform === "win32" ? "rg.exe" : "rg";
  const mode =
    process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK;
  for (const entry of envPath.split(delimiter)) {
    const dir = entry.trim().replace(/^"|"$/g, "");
    if (!dir) continue;
    const candidate = join(dir, binary);
    try {
      await access(candidate, mode);
      return candidate;
    } catch {
      continue;
    }
  }
  return undefined;
}

function decodeRgText(data?: { text?: string; bytes?: string }): string {
  if (typeof data?.text === "string") return data.text;
  if (typeof data?.bytes === "string")
    return Buffer.from(data.bytes, "base64").toString("utf8");
  return "";
}

type RgSpawnFallbackError = Error & { fallbackToNode?: boolean };

async function grepWithRipgrep(
  rgPath: string,
  searchPath: string,
  isDirectory: boolean,
  args: GrepArgs,
  signal?: AbortSignal,
): Promise<{
  content: [{ type: "text"; text: string }];
  details: GrepToolDetails | undefined;
}> {
  const contextValue =
    args.context && args.context > 0
      ? Math.min(Math.floor(args.context), Number.MAX_SAFE_INTEGER)
      : 0;
  const effectiveLimit = Math.max(
    1,
    Math.floor(args.limit ?? DEFAULT_GREP_LIMIT),
  );
  const formatPath = (filePath: string) => {
    if (isDirectory) {
      const rel = relative(searchPath, resolve(searchPath, filePath));
      if (rel && !rel.startsWith("..")) return toPosix(rel);
    }
    return basename(filePath);
  };
  const rgArgs = [
    "--no-config",
    "--json",
    "--line-number",
    "--color=never",
    "--hidden",
    "--glob",
    "!.git",
    "--glob",
    "!node_modules",
  ];
  if (args.ignoreCase) rgArgs.push("--ignore-case");
  if (args.literal) rgArgs.push("--fixed-strings");
  if (args.glob) rgArgs.push("--glob", normalizePattern(args.glob));
  if (contextValue > 0) rgArgs.push("--context", String(contextValue));
  rgArgs.push("--", args.pattern, isDirectory ? "." : searchPath);

  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(new Error("Operation aborted"));
      return;
    }
    let settled = false;
    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    const child = spawn(rgPath, rgArgs, {
      cwd: isDirectory ? searchPath : undefined,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const rl = createInterface({ input: child.stdout });
    let stderr = "";
    let matchCount = 0;
    let matchLimitReached = false;
    let linesTruncated = false;
    let aborted = false;
    let killedDueToLimit = false;
    const outputLines: string[] = [];
    let outputBytes = 0;
    let outputLineCount = 0;
    let lastFile: string | undefined;
    let limitHit = false;
    let trailingContextEnd = 0;
    let done = false;

    const cleanup = () => {
      rl.close();
      signal?.removeEventListener("abort", onAbort);
    };
    const stopChild = (dueToLimit = false) => {
      if (!child.killed) {
        killedDueToLimit = dueToLimit;
        child.kill();
      }
    };
    const onAbort = () => {
      aborted = true;
      stopChild();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const pushLine = (
      filePath: string,
      lineNumber: number,
      lineText: string,
      isMatch: boolean,
    ) => {
      lastFile = filePath;
      const rel = formatPath(filePath);
      const sanitized = lineText.replace(/\r?\n?$/, "");
      const truncated = truncateGrepLine(sanitized);
      if (truncated.wasTruncated) linesTruncated = true;
      const formatted = isMatch
        ? `${rel}:${lineNumber}: ${truncated.text}`
        : `${rel}-${lineNumber}- ${truncated.text}`;
      if (outputBytes - 1 <= DEFAULT_MAX_BYTES) outputLines.push(formatted);
      outputBytes += Buffer.byteLength(formatted, "utf8") + 1;
      outputLineCount += 1;
    };
    rl.on("line", (line) => {
      if (done || !line.trim()) return;
      let event: {
        type?: string;
        data?: {
          path?: { text?: string; bytes?: string };
          line_number?: number;
          lines?: { text?: string; bytes?: string };
        };
      };
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      const isMatch = event.type === "match";
      if (!isMatch && event.type !== "context") return;
      const filePath = decodeRgText(event.data?.path);
      const lineNumber = event.data?.line_number;
      if (!filePath || typeof lineNumber !== "number") return;
      const lineText = decodeRgText(event.data?.lines);
      if (!limitHit) {
        pushLine(filePath, lineNumber, lineText, isMatch);
        if (!isMatch) return;
        matchCount += 1;
        if (matchCount >= effectiveLimit) {
          limitHit = true;
          trailingContextEnd = lineNumber + contextValue;
        }
        return;
      }
      const inWindow =
        filePath === lastFile && lineNumber <= trailingContextEnd;
      if (inWindow) pushLine(filePath, lineNumber, lineText, false);
      if (isMatch) matchLimitReached = true;
      if (matchLimitReached && !(inWindow && lineNumber < trailingContextEnd)) {
        done = true;
        stopChild(true);
      }
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      cleanup();
      const err: RgSpawnFallbackError = new Error(error.message);
      if (
        error.code === "ENOENT" ||
        error.code === "EPERM" ||
        error.code === "EACCES"
      ) {
        err.fallbackToNode = true;
      }
      settle(() => rejectPromise(err));
    });
    child.on("close", (code) => {
      cleanup();
      if (aborted) {
        settle(() => rejectPromise(new Error("Operation aborted")));
        return;
      }
      if (!killedDueToLimit && code !== 0 && code !== 1) {
        const err: RgSpawnFallbackError = new Error(
          stderr.trim() || `ripgrep exited with code ${code}`,
        );
        if (/operation not permitted|permission denied/i.test(stderr)) {
          err.fallbackToNode = true;
        }
        settle(() => rejectPromise(err));
        return;
      }
      settle(() =>
        resolvePromise(
          formatGrepResult({
            outputLines,
            outputBytes,
            outputLineCount,
            matchCount,
            effectiveLimit,
            matchLimitReached,
            linesTruncated,
          }),
        ),
      );
    });
  });
}

function escapeLiteralPattern(value: string): string {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

export async function grepInNode(
  searchPath: string,
  isDirectory: boolean,
  args: GrepArgs,
  signal?: AbortSignal,
): Promise<{
  content: [{ type: "text"; text: string }];
  details: GrepToolDetails | undefined;
}> {
  if (signal?.aborted) throw new Error("Operation aborted");
  const contextValue =
    args.context && args.context > 0
      ? Math.min(Math.floor(args.context), Number.MAX_SAFE_INTEGER)
      : 0;
  const effectiveLimit = Math.max(
    1,
    Math.floor(args.limit ?? DEFAULT_GREP_LIMIT),
  );
  const regexSource = args.literal
    ? escapeLiteralPattern(args.pattern)
    : args.pattern;
  let matcher: RegExp;
  try {
    matcher = new RegExp(regexSource, args.ignoreCase ? "i" : "");
  } catch (error) {
    throw new Error(
      `Invalid search pattern: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const globFilter = args.glob ? compileGlobMatcher(args.glob) : undefined;
  const outputLines: string[] = [];
  let outputBytes = 0;
  let outputLineCount = 0;
  let matchCount = 0;
  let matchLimitReached = false;
  let linesTruncated = false;

  const pushLine = (
    displayPath: string,
    lineNumber: number,
    lineText: string,
    isMatch: boolean,
  ) => {
    const truncated = truncateGrepLine(lineText);
    if (truncated.wasTruncated) linesTruncated = true;
    const formatted = isMatch
      ? `${displayPath}:${lineNumber}: ${truncated.text}`
      : `${displayPath}-${lineNumber}- ${truncated.text}`;
    if (outputBytes - 1 <= DEFAULT_MAX_BYTES) outputLines.push(formatted);
    outputBytes += Buffer.byteLength(formatted, "utf8") + 1;
    outputLineCount += 1;
  };

  const scanFile = async (filePath: string, displayPath: string) => {
    if (signal?.aborted) throw new Error("Operation aborted");
    if (matchLimitReached) return;
    let info;
    try {
      info = await lstat(filePath);
    } catch {
      return;
    }
    if (!info.isFile() || info.size > MAX_GREP_FILE_BYTES) return;
    try {
      if (await isBinaryFile(filePath)) return;
    } catch {
      return;
    }
    let content: string;
    try {
      content = await readFile(filePath, "utf8");
    } catch {
      return;
    }
    const lines = content.split(/\r?\n/);
    if (lines.length > 0 && lines.at(-1) === "") lines.pop();
    const matchedIndices: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (matcher.test(lines[i]!)) matchedIndices.push(i);
    }
    if (matchedIndices.length === 0) return;
    const matchedSet = new Set(matchedIndices);
    const emittedLines = new Set<number>();
    for (const idx of matchedIndices) {
      if (matchCount >= effectiveLimit) {
        matchLimitReached = true;
        break;
      }
      const start = Math.max(0, idx - contextValue);
      const end = Math.min(lines.length - 1, idx + contextValue);
      for (let lineIdx = start; lineIdx <= end; lineIdx++) {
        if (emittedLines.has(lineIdx)) continue;
        const isCurrentMatch = lineIdx === idx;
        if (isCurrentMatch) {
          matchCount += 1;
          emittedLines.add(lineIdx);
          pushLine(displayPath, lineIdx + 1, lines[lineIdx]!, true);
        } else if (lineIdx < idx || !matchedSet.has(lineIdx)) {
          emittedLines.add(lineIdx);
          pushLine(displayPath, lineIdx + 1, lines[lineIdx]!, false);
        } else if (matchCount >= effectiveLimit) {
          matchLimitReached = true;
          emittedLines.add(lineIdx);
          pushLine(displayPath, lineIdx + 1, lines[lineIdx]!, false);
        }
      }
    }
  };

  if (!isDirectory) {
    await scanFile(searchPath, basename(searchPath));
  } else {
    const rootRules = await loadAncestorGitignoreRules(searchPath);
    const walk = async (
      dir: string,
      inheritedRules: readonly GitignoreRule[],
    ): Promise<void> => {
      if (signal?.aborted) throw new Error("Operation aborted");
      if (matchLimitReached) return;
      const localRules =
        dir === searchPath
          ? inheritedRules
          : [...inheritedRules, ...(await readGitignoreRules(dir))];
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (signal?.aborted) throw new Error("Operation aborted");
        if (matchLimitReached) return;
        if (entry.isSymbolicLink()) continue;
        const isDir = entry.isDirectory();
        const isFile = entry.isFile();
        if (!isDir && !isFile) continue;
        if (isDir && DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
        const fullPath = join(dir, entry.name);
        if (isIgnoredByRules(localRules, fullPath, isDir)) continue;
        if (isDir) {
          await walk(fullPath, localRules);
        } else {
          const relPosix = toPosix(relative(searchPath, fullPath));
          if (globFilter) {
            const matched = globFilter.match(relPosix);
            if (globFilter.negated ? matched : !matched) continue;
          }
          await scanFile(fullPath, relPosix);
        }
      }
    };
    await walk(searchPath, rootRules);
  }

  return formatGrepResult({
    outputLines,
    outputBytes,
    outputLineCount,
    matchCount,
    effectiveLimit,
    matchLimitReached,
    linesTruncated,
  });
}

export function createGuardedFindTool(
  workspace: string,
  resolvePath: (path: string) => Promise<string>,
  checkExists: (path: string) => Promise<boolean>,
): HostedTool {
  const base = createFindToolDefinition(workspace);
  const wrapped: typeof base = {
    ...base,
    execute: async (id, args, signal, update, ctx) => {
      const operations: FindToolOptions["operations"] = {
        exists: async (absolutePath) => checkExists(absolutePath),
        glob: async (pattern, cwd, options) => {
          const safeRoot = await resolvePath(cwd);
          return findFilesInDirectory(safeRoot, pattern, {
            ignore: options.ignore,
            limit: options.limit,
            signal,
          });
        },
      };
      const inner = createFindToolDefinition(workspace, { operations });
      return inner.execute(id, args, signal, update, ctx);
    },
  };
  return wrapped as HostedTool;
}

export function createGuardedGrepTool(
  workspace: string,
  resolvePath: (path: string) => Promise<string>,
  resolveRipgrep: () => Promise<string | undefined> = () => findLocalRipgrep(),
): HostedTool {
  return {
    name: "grep",
    label: "grep",
    description: `Search file contents for a pattern. Returns matching lines with file paths and line numbers. Respects .gitignore. Output is truncated to ${DEFAULT_GREP_LIMIT} matches or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). Long lines are truncated to ${GREP_MAX_LINE_LENGTH} chars.`,
    promptSnippet: "Search file contents for patterns (respects .gitignore)",
    parameters: grepSchema,
    execute: async (_id, rawArgs, signal, _update, ctx) => {
      const args = rawArgs as GrepArgs;
      if (signal?.aborted) throw new Error("Operation aborted");
      const rawPath = args.path || ".";
      const base = ctx?.cwd || workspace;
      const candidate = resolve(base, rawPath);
      const searchPath = await resolvePath(candidate);
      let info;
      try {
        info = await lstat(searchPath);
      } catch {
        throw new Error(`Path not found: ${searchPath}`);
      }
      const isDirectory = info.isDirectory();
      const rgPath = await resolveRipgrep();
      if (rgPath) {
        try {
          return await grepWithRipgrep(
            rgPath,
            searchPath,
            isDirectory,
            args,
            signal,
          );
        } catch (error) {
          if (!(error as RgSpawnFallbackError)?.fallbackToNode) throw error;
        }
      }
      return grepInNode(searchPath, isDirectory, args, signal);
    },
  };
}
