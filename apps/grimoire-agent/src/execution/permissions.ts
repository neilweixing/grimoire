import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { PermissionMode } from "@grimoire/core";
import { NetworkConfigSchema } from "@anthropic-ai/sandbox-runtime";
import { canonicalPath, type SandboxExecutor } from "./sandbox.js";

import { PermissionDeniedError, PolicyError } from "./policy-error.js";
export { PolicyError } from "./policy-error.js";
export const executionContext = new AsyncLocalStorage<SandboxExecutor>();

export class PermissionPolicy {
  private readonly modes = new Map<string, PermissionMode>();
  private readonly changes = new Map<string, AbortController>();
  constructor(
    readonly allowFullAccess = false,
    private readonly storagePath?: string,
  ) {
    if (!storagePath) return;
    try {
      const saved = JSON.parse(readFileSync(storagePath, "utf8"));
      for (const [id, mode] of Object.entries(saved))
        if (mode === "read-only" || mode === "workspace")
          this.modes.set(id, mode);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  private persist(modes: ReadonlyMap<string, PermissionMode>) {
    if (!this.storagePath) return;
    // Full access always requires a fresh acknowledgement after a service restart.
    const saved = Object.fromEntries(
      [...modes].map(([id, mode]) => [
        id,
        mode === "full" ? "workspace" : mode,
      ]),
    );
    const temp = `${this.storagePath}.tmp`;
    writeFileSync(temp, JSON.stringify(saved), { mode: 0o600 });
    renameSync(temp, this.storagePath);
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
  cancelPendingApprovals(threadId: string) {
    this.invalidate(threadId);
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
        "write",
        "edit",
        "bash",
        "powershell",
        "inspect_dataset",
        "ask_user",
        "browser_navigate",
        "browser_snapshot",
        "browser_click",
        "browser_type",
      ].includes(tool)
    )
      return "deny";
    if (
      [
        "read",
        "ls",
        "inspect_dataset",
        "ask_user",
        "browser_navigate",
        "browser_snapshot",
        "browser_click",
        "browser_type",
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

export class AuditLog {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }
  record(
    threadId: string,
    toolCallId: string,
    tool: string,
    args: unknown,
    outcome: string,
  ) {
    // Store hashes rather than source code, command contents, or credentials.
    appendFileSync(
      this.path,
      JSON.stringify({
        at: new Date().toISOString(),
        threadId,
        toolCallId,
        tool,
        argsHash: createHash("sha256")
          .update(JSON.stringify(args))
          .digest("hex"),
        outcome,
      }) + "\n",
      { mode: 0o600 },
    );
  }
}

export type HostedTool = ToolDefinition<any, any, any>;
export function protectTool<T extends HostedTool>(
  tool: T,
  policy: PermissionPolicy,
  executorFor: (mode: PermissionMode) => SandboxExecutor,
  audit: AuditLog,
  checkReadPath?: (path: string) => Promise<string | undefined>,
  onPermissionDenied?: (threadId: string) => void,
): T {
  return {
    ...tool,
    executionMode: "sequential",
    async execute(id, originalArgs, signal, update, ctx) {
      const args = structuredClone(originalArgs);
      const threadId = ctx.sessionManager.getSessionId();
      const mode = policy.mode(threadId);
      const permissionChange = policy.changeSignal(threadId);
      let executor = executorFor(mode);
      const log = (outcome: string) =>
        audit.record(threadId, id, tool.name, args, outcome);
      try {
        signal?.throwIfAborted();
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
          if (["read", "ls"].includes(tool.name))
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
      } catch (error) {
        log(error instanceof PolicyError ? "denied" : "failed");
        if (error instanceof PermissionDeniedError && !signal?.aborted)
          onPermissionDenied?.(threadId);
        throw error;
      }
    },
  };
}
