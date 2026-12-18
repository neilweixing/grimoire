import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Size limit for the application-owned global instructions file. */
export const MAX_GLOBAL_AGENTS_BYTES = 64 * 1024;

export type GlobalAgents = {
  /** Absolute path to the single supported global instructions file. */
  path: string;
  /** Normalized file content, undefined when the file is missing, empty, or ignored. */
  content?: string;
  /** Stable signature used to detect changes between runs. */
  signature: string;
  /** Safe diagnostic message; never contains file content or host error details. */
  issue?: { path: string; message: string };
};

export function resolveGlobalAgentsFile(dataDir: string): string {
  return join(resolve(dataDir), "AGENTS.md");
}

/**
 * Read only the configured global instructions file. Missing and empty files
 * are valid; symlinks and non-regular files are rejected, and failures never
 * block normal chat.
 */
export function readGlobalAgentsFile(path: string): GlobalAgents {
  const issue = (message: string): GlobalAgents => ({
    path,
    signature: `issue:${message}`,
    issue: { path, message },
  });
  let stats: ReturnType<typeof lstatSync>;
  try {
    stats = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { path, signature: "missing" };
    return issue("Could not read the global AGENTS.md file.");
  }
  if (stats.isSymbolicLink())
    return issue("Ignored global AGENTS.md symlink; use a regular file.");
  if (!stats.isFile())
    return issue("Ignored global AGENTS.md; only regular files are supported.");
  const limit = `Ignored global AGENTS.md; the file exceeds ${MAX_GLOBAL_AGENTS_BYTES / 1024} KiB.`;
  if (stats.size > MAX_GLOBAL_AGENTS_BYTES) return issue(limit);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return issue("Could not read the global AGENTS.md file.");
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_GLOBAL_AGENTS_BYTES)
    return issue(limit);
  const content = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!content.trim()) return { path, signature: "empty" };
  return {
    path,
    content,
    signature: `sha256:${createHash("sha256").update(content).digest("hex")}`,
  };
}
