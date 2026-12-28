import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import { JsonFileStore } from "../shared/json-file-store.js";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { BROWSER_TOOL_NAMES, type PermissionMode } from "@grimoire/core";
import { NetworkConfigSchema } from "@anthropic-ai/sandbox-runtime";
import { canonicalPath, type SandboxExecutor } from "./sandbox.js";
import type { ToolExecutionGate } from "./tool-execution-gate.js";

import { PermissionDeniedError, PolicyError } from "./policy-error.js";
export { PolicyError } from "./policy-error.js";
export const executionContext = new AsyncLocalStorage<SandboxExecutor>();

export class PermissionPolicy {
  private readonly modes = new Map<string, PermissionMode>();
  private readonly changes = new Map<string, AbortController>();
  private readonly store?: JsonFileStore<Record<string, PermissionMode>>;
  constructor(
    readonly allowFullAccess = false,
    private readonly storagePath?: string,
  ) {
    if (!storagePath) return;
    this.store = new JsonFileStore<Record<string, PermissionMode>>(storagePath);
    const saved = this.store.read();
    if (!saved) return;
    for (const [id, mode] of Object.entries(saved))
      if (mode === "read-only" || mode === "workspace")
        this.modes.set(id, mode);
  }
  private persist(modes: ReadonlyMap<string, PermissionMode>) {
    if (!this.store) return;
    // Full access always requires a fresh acknowledgement after a service restart.
    const saved = Object.fromEntries(
      [...modes].map(([id, mode]) => [
        id,
        mode === "full" ? "workspace" : mode,
      ]),
    );
    this.store.write(saved);
  }
  mode(threadId: string): PermissionMode {
    return this.modes.get(threadId) ?? "workspace";
  }
  changeSignal(threadId: string): AbortSignal {
    let change = this.changes.get(threadId);
    if (!change) {
      change = new AbortController();
      this.changes.set(threadId, change);
    }
    return change.signal;
  }
  private invalidate(threadId: string) {
    const change = this.changes.get(threadId);
    this.changes.delete(threadId);
    change?.abort();
  }

  setMode(threadId: string, mode: PermissionMode, acknowledged = false) {
    if (mode === "full" && (!this.allowFullAccess || !acknowledged))
      throw new PolicyError(
        "Full access requires server enablement and explicit acknowledgement.",
      );
    const previous = this.mode(threadId);
    const next = new Map(this.modes);
    next.set(threadId, mode);
    this.persist(next);
    this.modes.set(threadId, mode);
    if (previous !== mode) this.invalidate(threadId);
  }
  forget(threadId: string) {
    const next = new Map(this.modes);
    next.delete(threadId);
    this.persist(next);
    this.modes.delete(threadId);
    this.invalidate(threadId);
  }
  decide(threadId: string, tool: string): "allow" | "ask" | "deny" {
    if (
      ![
        "read",
        "ls",
        "grep",
        "find",
        "write",
        "edit",
        "bash",
        "powershell",
        "inspect_dataset",
        "ask_user",
        "todo",
        ...BROWSER_TOOL_NAMES,
      ].includes(tool)
    )
      return "deny";
    if (
      [
        "read",
        "ls",
        "grep",
        "find",
        "inspect_dataset",
        "ask_user",
        "todo",
        ...BROWSER_TOOL_NAMES,
      ].includes(tool)
    )
      return "allow";
    if (
      this.mode(threadId) === "read-only" &&
      !["bash", "powershell"].includes(tool)
    )
      return "deny";
    return "allow";
  }
  decideExternal(
    threadId: string,
    readOnly: boolean,
  ): "allow" | "ask" | "deny" {
    if (this.mode(threadId) === "full") return "allow";
    if (this.mode(threadId) === "read-only" && !readOnly) return "deny";
    // External tools do not run in the command sandbox; their scope needs approval.
    return "ask";
  }
}

const AUDIT_MAX_BYTES = 5 * 1024 * 1024;
const AUDIT_MAX_FILES = 3;

const liveAuditLogs = new Set<AuditLog>();
let auditExitRegistered = false;
function registerAuditExit(log: AuditLog) {
  liveAuditLogs.add(log);
  if (auditExitRegistered) return;
  auditExitRegistered = true;
  process.once("exit", () => {
    for (const entry of liveAuditLogs) entry.flush();
  });
}

/** Buffered JSONL audit log with size-based rotation and synchronous flush on exit. */
export class AuditLog {
  private pending: string[] = [];
  private pendingBytes = 0;
  private scheduled = false;
  private closed = false;
  constructor(
    private readonly path: string,
    private readonly maxBytes = AUDIT_MAX_BYTES,
    private readonly maxFiles = AUDIT_MAX_FILES,
  ) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    registerAuditExit(this);
  }
  record(
    threadId: string,
    toolCallId: string,
    tool: string,
    args: unknown,
    outcome: string,
  ) {
    if (this.closed) return;
    // Store hashes rather than source code, command contents, or credentials.
    const line =
      JSON.stringify({
        at: new Date().toISOString(),
        threadId,
        toolCallId,
        tool,
        argsHash: createHash("sha256")
          .update(JSON.stringify(args))
          .digest("hex"),
        outcome,
      }) + "\n";
    this.pending.push(line);
    this.pendingBytes += Buffer.byteLength(line);
    if (!this.scheduled) {
      this.scheduled = true;
      // Flush after the current synchronous tool step so the file is current
      // before the next awaited boundary without blocking execution.
      queueMicrotask(() => {
        this.scheduled = false;
        this.flush();
      });
    }
  }
  /** Write buffered lines now; safe to call from process exit handlers. */
  flush() {
    if (!this.pending.length) return;
    const payload = this.pending.join("");
    this.pending = [];
    this.pendingBytes = 0;
    try {
      this.rotateIfNeeded(Buffer.byteLength(payload));
      const fd = openSync(this.path, "a", 0o600);
      try {
        writeSync(fd, payload);
      } finally {
        closeSync(fd);
      }
    } catch {
      // Logging must never break tool execution or shutdown.
    }
  }
  close() {
    this.flush();
    this.closed = true;
    liveAuditLogs.delete(this);
  }
  private rotateIfNeeded(incoming: number) {
    if (!existsSync(this.path)) return;
    const size = statSync(this.path).size;
    if (size + incoming <= this.maxBytes) return;
    const rotated = `${this.path}.1`;
    rmSync(`${this.path}.${this.maxFiles}`, { force: true });
    for (let index = this.maxFiles - 1; index >= 1; index--) {
      const from = `${this.path}.${index}`;
      if (existsSync(from)) renameSync(from, `${this.path}.${index + 1}`);
    }
    renameSync(this.path, rotated);
  }
}

// Stateless read-only tools take shared read locks; mutating, approval-gated,
// and browser tools take exclusive write locks when a ToolExecutionGate is
// attached. Interactive prompts always remain a Pi-native sequential barrier.
const PARALLEL_READ_TOOLS = new Set([
  "read",
  "ls",
  "grep",
  "find",
  "inspect_dataset",
]);
const SEARCH_TOOLS = new Set(["grep", "find"]);
const ALWAYS_SEQUENTIAL_TOOLS = new Set(["ask_user"]);

export type HostedTool = ToolDefinition<any, any, any>;
export function protectTool<T extends HostedTool>(
  tool: T,
  policy: PermissionPolicy,
  executorFor: (mode: PermissionMode) => SandboxExecutor,
  audit: AuditLog,
  _checkReadPath?: (path: string) => Promise<string | undefined>,
  gate?: ToolExecutionGate,
): T {
  const isRead = PARALLEL_READ_TOOLS.has(tool.name);
  const isSearch = SEARCH_TOOLS.has(tool.name);
  const alwaysSequential = ALWAYS_SEQUENTIAL_TOOLS.has(tool.name);
  const useGate = Boolean(gate) && !alwaysSequential;
  return {
    ...tool,
    executionMode: alwaysSequential
      ? "sequential"
      : tool.executionMode === "sequential"
        ? "sequential"
        : isRead || useGate
          ? "parallel"
          : "sequential",
    async execute(id, originalArgs, signal, update, ctx) {
      const args = structuredClone(originalArgs);
      const threadId = ctx.sessionManager.getSessionId();
      const log = (outcome: string) =>
        audit.record(threadId, id, tool.name, args, outcome);
      const run = async () => {
        signal?.throwIfAborted();
        const mode = policy.mode(threadId);
        const permissionChange = policy.changeSignal(threadId);
        let executor = executorFor(mode);
        let decision = policy.decide(threadId, tool.name);
        if (decision === "deny")
          throw new PermissionDeniedError(
            `Permission denied: ${tool.name} in ${mode} mode.`,
          );
        if (
          ["bash", "powershell"].includes(tool.name) &&
          !executor.shellAvailable()
        )
          throw new PolicyError(
            "The sandbox is unavailable. Command execution is disabled.",
          );
        const record =
          args && typeof args === "object"
            ? (args as Record<string, unknown>)
            : {};
        const path = typeof record.path === "string" ? record.path : undefined;
        const shell = ["bash", "powershell"].includes(tool.name);
        const writing = ["write", "edit"].includes(tool.name);
        const networkDomains =
          shell && Array.isArray(record.networkDomains)
            ? (record.networkDomains as string[])
            : [];
        const network =
          shell && (record.network === true || networkDomains.length > 0);
        if (
          record.networkDomains !== undefined &&
          (!Array.isArray(record.networkDomains) ||
            record.networkDomains.some((entry) => typeof entry !== "string"))
        )
          throw new PolicyError("networkDomains must be a list of domains.");
        if (
          networkDomains.length &&
          !NetworkConfigSchema.safeParse({
            allowedDomains: networkDomains,
            deniedDomains: [],
          }).success
        )
          throw new PolicyError(
            "networkDomains must contain valid domain patterns.",
          );
        const rawWritePaths = shell ? record.writePaths : undefined;
        if (
          rawWritePaths !== undefined &&
          (!Array.isArray(rawWritePaths) ||
            rawWritePaths.some((entry) => typeof entry !== "string"))
        )
          throw new PolicyError("writePaths must be a list of paths.");
        const writePaths = await Promise.all(
          ((rawWritePaths ?? []) as string[]).map((entry) =>
            canonicalPath(executor.root, entry),
          ),
        );
        if (mode === "read-only" && (network || writePaths.length))
          throw new PermissionDeniedError(
            "Read-only mode does not allow network access or additional write paths.",
          );
        let target: string | undefined;
        if (path !== undefined) {
          if (["read", "ls", "grep", "find"].includes(tool.name))
            executor = executorFor("full");
          else {
            try {
              await executor.checkPath(path);
            } catch (error) {
              if (
                !(error instanceof PolicyError) ||
                !writing ||
                mode !== "workspace"
              )
                throw error;
              decision = "ask";
              executor = executorFor("full");
            }
          }
          target = await executor.checkPath(path);
          record.path = target;
        }
        if (mode === "workspace" && shell) {
          for (const entry of writePaths) {
            try {
              await executor.checkPath(entry);
            } catch (error) {
              if (!(error instanceof PolicyError)) throw error;
              decision = "ask";
            }
          }
        }
        const before =
          target && writing ? await executor.fingerprint(target) : undefined;
        if (decision === "ask") {
          log("approval-requested");
          const approved =
            ctx.hasUI &&
            (await ctx.ui.confirm(
              "Grimoire · Approval required",
              JSON.stringify(
                { tool: tool.name, workspace: executor.root, arguments: args },
                null,
                2,
              ),
              {
                signal: signal
                  ? AbortSignal.any([signal, permissionChange])
                  : permissionChange,
                timeout: 300_000,
              },
            ));
          if (permissionChange.aborted)
            throw new PermissionDeniedError(
              "Permission mode changed. Please retry.",
            );
          if (!approved)
            throw new PermissionDeniedError(
              "Approval denied, cancelled, or expired.",
            );
          log("approved");
        }
        signal?.throwIfAborted();
        if (path !== undefined && (await executor.checkPath(path)) !== target)
          throw new PolicyError(
            "The file path changed while approval was pending. Please retry.",
          );
        if (
          before !== undefined &&
          before !== (await executor.fingerprint(target!))
        )
          throw new PolicyError(
            "The file changed while approval was pending. Please retry.",
          );
        if (shell)
          executor = executor.withAccess({
            readOnly: mode === "read-only",
            allowNetwork: mode !== "read-only",
            networkDomains,
            writePaths,
          });
        if (permissionChange.aborted || policy.mode(threadId) !== mode)
          throw new PermissionDeniedError(
            "Permission mode changed. Please retry.",
          );
        // An executing tool keeps its captured executor and original run signal.
        const result = await executionContext.run(executor, () =>
          tool.execute(id, args, signal, update, ctx),
        );
        log("completed");
        return result;
      };
      try {
        return useGate
          ? await gate!.run(threadId, isRead ? "read" : "write", signal, run, {
              search: isSearch,
            })
          : await run();
      } catch (error) {
        log(error instanceof PolicyError ? "denied" : "failed");
        throw error;
      }
    },
  };
}
