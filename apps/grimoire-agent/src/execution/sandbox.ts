import {
  access,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { realpathSync, mkdirSync, mkdtempSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import {
  SandboxManager,
  type SandboxRuntimeConfig,
} from "@anthropic-ai/sandbox-runtime";
import {
  getPowerShellConfig,
  type BashOperations,
} from "@earendil-works/pi-coding-agent";
import { wrapSandboxCommand } from "./sandbox-runtime.js";
import { PermissionDeniedError, PolicyError } from "./policy-error.js";

export type SandboxAccess = {
  readOnly?: boolean;
  allowNetwork?: boolean;
  networkDomains?: string[];
  writePaths?: string[];
};

export async function canonicalPath(
  root: string,
  path: string,
): Promise<string> {
  const absolute = resolve(root, path);
  let parent = absolute;
  const missing: string[] = [];
  while (true) {
    try {
      return resolve(await realpath(parent), ...missing);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const next = dirname(parent);
      if (next === parent) throw error;
      missing.unshift(parent.slice(next.length + (next.endsWith(sep) ? 0 : 1)));
      parent = next;
    }
  }
}

const inside = (root: string, path: string) => {
  const local = relative(root, path);
  return local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local);
};

/** Replace this interface to delegate tools to a remote sandbox or micro-VM. */
export interface SandboxExecutor {
  readonly root: string;
  readonly kind: string;
  shellAvailable(): boolean;
  withAccess(access: SandboxAccess): SandboxExecutor;
  checkPath(path: string): Promise<string>;
  fingerprint(path: string): Promise<string>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  access(path: string): Promise<void>;
  stat(path: string): Promise<{ isDirectory(): boolean }>;
  readdir(path: string): Promise<string[]>;
  exec: BashOperations["exec"];
}

export class NativeSandboxExecutor implements SandboxExecutor {
  readonly root: string;
  readonly kind: string;
  readonly dependencyErrors: string[];
  private runtimeDir?: string;
  private fallbackRuntimeDir?: string;
  constructor(
    root: string,
    private readonly unrestricted = false,
    private readonly readOnlyPaths: () => string[] = () => [],
    runtimeDir?: string,
    private readonly accessScope: SandboxAccess = {},
    private readonly hostEnvironment: () => Promise<NodeJS.ProcessEnv> = async () =>
      process.env,
    private readonly additionalRoots: () => string[] = () => [],
  ) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.root = realpathSync(root);
    if (runtimeDir) {
      const candidate = resolve(runtimeDir);
      if (!this.roots().some((projectRoot) => inside(projectRoot, candidate)))
        this.runtimeDir = candidate;
    }
    this.kind = unrestricted ? "host" : "native";
    this.dependencyErrors = ["darwin", "linux"].includes(process.platform)
      ? SandboxManager.checkDependencies().errors
      : ["Native sandbox supports macOS and Linux only."];
  }
  shellAvailable() {
    return this.unrestricted || this.dependencyErrors.length === 0;
  }
  private availableAdditionalRoots(): string[] {
    const seen = new Set<string>([this.root]);
    const result: string[] = [];
    for (const candidate of this.additionalRoots()) {
      try {
        const canonical = realpathSync(candidate);
        if (seen.has(canonical) || !statSync(canonical).isDirectory()) continue;
        seen.add(canonical);
        result.push(canonical);
      } catch {
        // Missing or moved additional folders must not block the project.
      }
    }
    return result;
  }
  private roots(): string[] {
    return [this.root, ...this.availableAdditionalRoots()];
  }
  withAccess(access: SandboxAccess): SandboxExecutor {
    const next = new NativeSandboxExecutor(
      this.root,
      this.unrestricted,
      this.readOnlyPaths,
      this.runtimeDir,
      access,
      this.hostEnvironment,
      this.additionalRoots,
    );
    next.fallbackRuntimeDir = this.fallbackRuntimeDir;
    return next;
  }
  async checkPath(path: string): Promise<string> {
    const absolute = await canonicalPath(this.root, path);
    if (
      !this.unrestricted &&
      !this.roots().some((root) => inside(root, absolute)) &&
      !this.accessScope.writePaths?.some((entry) => inside(entry, absolute))
    )
      throw new PermissionDeniedError(
        "Path is outside the configured workspace.",
      );
    try {
      const info = await lstat(absolute);
      if (!this.unrestricted && info.isFile() && info.nlink > 1)
        throw new PermissionDeniedError(
          "Linked files require explicit approval.",
        );
      if (!info.isDirectory() && !info.isFile())
        throw new PermissionDeniedError("Special files are not allowed.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (this.unrestricted) return absolute;
    if ((await realpath(this.root)) !== this.root)
      throw new PolicyError("Workspace changed.");
    return absolute;
  }
  async fingerprint(path: string) {
    try {
      return createHash("sha256")
        .update(await this.readFile(path))
        .digest("hex");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
      throw error;
    }
  }
  async readFile(path: string) {
    const safe = await this.checkPath(path);
    const info = await lstat(safe);
    if (info.size > 8 * 1024 * 1024)
      throw new PolicyError("File exceeds the 8 MiB read limit.");
    return readFile(safe);
  }
  async writeFile(path: string, content: string) {
    if (this.accessScope.readOnly)
      throw new PermissionDeniedError(
        "File writes are disabled in read-only mode.",
      );
    if (Buffer.byteLength(content) > 1024 * 1024)
      throw new PolicyError("File exceeds the 1 MiB write limit.");
    const safe = await this.checkPath(path);
    await mkdir(dirname(safe), { recursive: true });
    await this.checkPath(safe);
    await writeFile(safe, content, { mode: 0o600 });
  }
  async mkdir(path: string) {
    if (this.accessScope.readOnly)
      throw new PermissionDeniedError(
        "File writes are disabled in read-only mode.",
      );
    await mkdir(await this.checkPath(path), { recursive: true });
  }
  async access(path: string) {
    await access(await this.checkPath(path));
  }
  async stat(path: string) {
    return lstat(await this.checkPath(path));
  }
  async readdir(path: string) {
    return readdir(await this.checkPath(path));
  }
  private shellDirectories() {
    // Development data or newly added folders can enclose runtimeDir; fall back
    // to an external temp directory while keeping the original path intact.
    const projectRoots = this.roots();
    const isOutsideAll = (dir: string) => {
      const canonical = realpathSync(dir);
      return projectRoots.every(
        (projectRoot) => !inside(projectRoot, canonical),
      );
    };
    let selectedDir: string | undefined;
    if (this.runtimeDir) {
      mkdirSync(this.runtimeDir, { recursive: true, mode: 0o700 });
      if (isOutsideAll(this.runtimeDir)) selectedDir = this.runtimeDir;
    }
    if (!selectedDir) {
      if (
        !this.fallbackRuntimeDir ||
        !isOutsideAll(
          (() => {
            mkdirSync(this.fallbackRuntimeDir, {
              recursive: true,
              mode: 0o700,
            });
            return this.fallbackRuntimeDir;
          })(),
        )
      ) {
        this.fallbackRuntimeDir = mkdtempSync(
          join(tmpdir(), "grimoire-shell-"),
        );
      }
      selectedDir = this.fallbackRuntimeDir;
    }
    mkdirSync(selectedDir, { recursive: true, mode: 0o700 });
    const root = realpathSync(selectedDir);
    if (projectRoots.some((projectRoot) => inside(projectRoot, root)))
      throw new PolicyError("Shell runtime must be outside the workspace.");
    const home = join(root, "home");
    const temporary = join(root, "tmp");
    for (const path of [
      home,
      temporary,
      join(home, ".cache"),
      join(home, ".config"),
      join(home, ".local", "share"),
      join(home, ".local", "state"),
      ...(process.platform === "win32"
        ? [join(home, "AppData", "Roaming"), join(home, "AppData", "Local")]
        : []),
    ])
      mkdirSync(path, { recursive: true, mode: 0o700 });
    return { root, home, temporary };
  }
  private config(runtimeRoot: string): SandboxRuntimeConfig {
    const projectRoots = this.roots();
    return {
      network: {
        allowedDomains: this.accessScope.readOnly
          ? []
          : (this.accessScope.networkDomains ?? []),
        deniedDomains: this.accessScope.readOnly ? ["*"] : [],
        strictAllowlist: false,
        allowLocalBinding: false,
      },
      filesystem: {
        denyRead: [],
        allowRead: [],
        allowWrite: this.accessScope.readOnly
          ? [runtimeRoot]
          : [
              ...projectRoots,
              runtimeRoot,
              ...(this.accessScope.writePaths ?? []),
            ],
        denyWrite: this.accessScope.readOnly ? projectRoots : [],
      },
    };
  }
  exec: BashOperations["exec"] = async (command, _cwd, options) => {
    options.signal?.throwIfAborted();
    if (!this.shellAvailable())
      throw new PolicyError(
        `Sandbox unavailable: ${this.dependencyErrors.join("; ")}`,
      );
    const directories = this.shellDirectories();
    const commandId = randomBytes(16).toString("base64url");
    let sandbox: Awaited<ReturnType<typeof wrapSandboxCommand>> | undefined;
    let argv = ["/bin/bash", "--noprofile", "--norc", "-c", command];
    if (process.platform === "win32") {
      const config = getPowerShellConfig();
      argv = [config.shell, ...config.args, command];
    }
    if (!this.unrestricted) {
      sandbox = await wrapSandboxCommand({
        // SRT injects its own TMPDIR; restore the per-project temp path inside the sandbox.
        command: `export TMPDIR="$TEMP"\n${command}`,
        commandText: command,
        commandId,
        cwd: this.root,
        config: this.config(directories.root),
        allowNetwork:
          this.accessScope.allowNetwork === true && !this.accessScope.readOnly,
        signal: options.signal,
      });
      argv = sandbox.argv;
    }
    // Full access inherits the host environment; sandboxed modes keep the allowlist.
    // Runtime directories stay isolated in every mode.
    const inherited = this.unrestricted ? await this.hostEnvironment() : {};
    options.signal?.throwIfAborted();
    const env = {
      ...inherited,
      PATH: inherited.PATH || process.env.PATH || "/usr/bin:/bin",
      HOME: directories.home,
      LANG: this.unrestricted ? inherited.LANG || "en_US.UTF-8" : "en_US.UTF-8",
      TMPDIR: directories.temporary,
      TEMP: directories.temporary,
      TMP: directories.temporary,
      XDG_CACHE_HOME: join(directories.home, ".cache"),
      XDG_CONFIG_HOME: join(directories.home, ".config"),
      XDG_DATA_HOME: join(directories.home, ".local", "share"),
      XDG_STATE_HOME: join(directories.home, ".local", "state"),
      ...(process.platform === "win32"
        ? {
            SystemRoot: process.env.SystemRoot,
            WINDIR: process.env.WINDIR,
            USERPROFILE: directories.home,
            APPDATA: join(directories.home, "AppData", "Roaming"),
            LOCALAPPDATA: join(directories.home, "AppData", "Local"),
          }
        : {}),
    };
    return new Promise((resolvePromise, reject) => {
      const child = spawn(argv[0]!, argv.slice(1), {
        cwd: this.root,
        env,
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let finished = false;
      let outputBytes = 0;
      let outputText = "";
      const terminate = () => {
        if (child.pid) {
          if (process.platform === "win32") {
            const killer = spawn(
              "taskkill.exe",
              ["/PID", String(child.pid), "/T", "/F"],
              { stdio: "ignore", windowsHide: true, env },
            );
            killer.once("error", () => {});
            return;
          }
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
        }
      };
      const abort = () => terminate();
      const timeout = setTimeout(
        terminate,
        Math.min(Math.max((options.timeout ?? 60) * 1000, 1000), 120_000),
      );
      options.signal?.addEventListener("abort", abort, { once: true });
      sandbox?.failure.addEventListener("abort", terminate, { once: true });
      if (sandbox?.failure.aborted) terminate();
      if (options.signal?.aborted) terminate();
      const data = (chunk: Buffer) => {
        outputText = (outputText + chunk.toString()).slice(-32_000);
        const remaining = 32_000 - outputBytes;
        outputBytes += chunk.length;
        if (remaining > 0) options.onData(chunk.subarray(0, remaining));
      };
      child.stdout.on("data", data);
      child.stderr.on("data", data);
      const cleanup = () => {
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", abort);
        sandbox?.failure.removeEventListener("abort", terminate);
        terminate();
      };
      child.once("error", (error) => {
        if (!finished) {
          finished = true;
          cleanup();
          void (sandbox?.finish() ?? Promise.resolve()).finally(() =>
            reject(error),
          );
        }
      });
      child.once("close", async (code) => {
        if (!finished) {
          finished = true;
          cleanup();
          const violations = await sandbox?.finish();
          if (code !== 0 && !this.unrestricted) {
            if (
              violations ||
              /operation not permitted|permission denied|403.*proxy|proxy.*403/i.test(
                outputText,
              )
            )
              options.onData(
                Buffer.from(
                  this.accessScope.readOnly
                    ? "\nGrimoire sandbox: read-only mode blocks file writes and command networking. Never retry a partially completed command without checking its effects.\n"
                    : "\nGrimoire sandbox: project-external writes require approval. Retry with explicit writePaths to request permission. Command networking does not require approval. Never retry a partially completed command without checking its effects.\n",
                ),
              );
          }
          resolvePromise({ exitCode: code ?? 137 });
        }
      });
    });
  };
}
