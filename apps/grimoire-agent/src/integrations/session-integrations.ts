import type {
  ExtensionAPI,
  ExtensionContext,
  McpServerConfig,
} from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { TODO_TOOL_NAME, thinkingLevelSchema } from "@grimoire/core";
import { AuditLog, PermissionPolicy } from "../execution/permissions.js";
import type { IntegrationStore } from "./integrations.js";

export type CompactionOutcome =
  "compacted" | "busy" | "empty" | "cancelled" | "failed";

/** Per-project extension sessions, diagnostics, and deferred reloads. */
export class SessionIntegrations {
  readonly controlCommand = `grimoire-session-${randomUUID()}`;
  private readonly integrationRuntimes = new Map<
    string,
    {
      api: ExtensionAPI;
      idle: () => boolean;
      model: () => ExtensionContext["model"];
      skills: () => string;
      agents: () => string;
      compact: () => Promise<CompactionOutcome>;
      checkpoint: () => void;
    }
  >();
  private readonly integrationIssues = new Map<
    string,
    { message: string; source?: "mcp" }[]
  >();
  private readonly pendingReloads = new Set<string>();
  private resourceIssues: { path?: string; message: string }[] = [];
  constructor(
    private readonly integrations: IntegrationStore,
    private readonly workspace: string,
    private readonly policy: PermissionPolicy,
    private readonly audit: AuditLog,
  ) {}
  attach(
    pi: ExtensionAPI,
    getSkills: () => string,
    getAgents: () => string,
    toolNames: string[],
    isCurrent = () => true,
  ) {
    pi.registerCommand(this.controlCommand, {
      description: "Apply host session configuration through native Pi actions",
      handler: async (args) => {
        // Pi runs extension commands immediately, including during a live run.
        if (args.startsWith("thinking "))
          pi.setThinkingLevel(thinkingLevelSchema.parse(args.slice(9)));
        else throw new Error("Unknown host session action.");
      },
    });
    const hosted = new Set(toolNames);
    const issues: { message: string; source?: "mcp" }[] = [];
    for (const [name, config] of Object.entries(
      this.integrations.config().mcp.mcpServers,
    )) {
      try {
        pi.registerMcpServer(name, config as unknown as McpServerConfig);
      } catch (error) {
        issues.push({
          message: `${name}: ${error instanceof Error ? error.message : String(error)}`,
          source: "mcp",
        });
      }
    }
    pi.on("session_start", (_event, ctx) => {
      if (!isCurrent()) return;
      const id = ctx.sessionManager.getSessionId();
      this.integrationRuntimes.set(id, {
        api: pi,
        idle: () => ctx.isIdle(),
        model: () => ctx.model,
        skills: getSkills,
        agents: getAgents,
        compact: () => {
          if (!isCurrent()) return Promise.resolve("cancelled");
          if (!ctx.isIdle() || ctx.hasPendingMessages())
            return Promise.resolve("busy");
          return new Promise((resolve) =>
            ctx.compact({
              onComplete: () => resolve("compacted"),
              onError: ({ message }) => {
                if (
                  message === "Already compacted" ||
                  message === "Nothing to compact (session too small)"
                )
                  resolve("empty");
                else if (message === "Compaction cancelled")
                  resolve("cancelled");
                else resolve("failed");
              },
            }),
          );
        },
        checkpoint: () => {
          // Pi defers files for empty chats. Preserve their native entries before
          // replacing an idle host so its original session ID can be reopened.
          const path = ctx.sessionManager.getSessionFile();
          const header = ctx.sessionManager.getHeader();
          if (path && header && !existsSync(path))
            writeFileSync(
              path,
              [header, ...ctx.sessionManager.getEntries()]
                .map((entry) => JSON.stringify(entry))
                .join("\n") + "\n",
              { mode: 0o600, flag: "wx" },
            );
        },
      });
      this.integrationIssues.set(id, issues);
      this.pendingReloads.delete(id);
    });
    pi.on("tool_call", async (event, ctx) => {
      if (
        hosted.has(event.toolName) ||
        ["codemode", "tool_search"].includes(event.toolName)
      )
        return;
      const id = ctx.sessionManager.getSessionId();
      const mode = this.policy.mode(id);
      const permissionChange = this.policy.changeSignal(id);
      const tool = pi.getAllTools().find((t) => t.name === event.toolName);
      const readOnly =
        tool?.annotations?.readOnlyHint === true &&
        tool?.annotations?.destructiveHint !== true;
      const builtinTodo =
        event.toolName === TODO_TOOL_NAME &&
        tool?.sourceInfo.path === "<inline:grimoire-todo>";
      const decision = tool
        ? builtinTodo ||
          this.integrations.plugins.isMemoryTool(tool.sourceInfo.path)
          ? "allow"
          : this.policy.decideExternal(id, readOnly)
        : "deny";
      const args = structuredClone(event.input);
      const log = (outcome: string) =>
        this.audit.record(id, event.toolCallId, event.toolName, args, outcome);
      const deny = (reason: string) => {
        return { block: true, reason };
      };
      if (decision === "deny") {
        log("denied");
        return deny(`Permission denied: ${event.toolName} in ${mode} mode.`);
      }
      if (decision === "ask") {
        log("approval-requested");
        const approved =
          ctx.hasUI &&
          (await ctx.ui.confirm(
            "Grimoire · Approval required",
            JSON.stringify(
              {
                tool: event.toolName,
                workspace: this.workspace,
                arguments: args,
              },
              null,
              2,
            ),
            {
              signal: ctx.signal
                ? AbortSignal.any([ctx.signal, permissionChange])
                : permissionChange,
              timeout: 300_000,
            },
          ));
        if (!approved || ctx.signal?.aborted || permissionChange.aborted) {
          log("denied");
          return deny(
            "Approval denied, cancelled, expired, or permissions changed.",
          );
        }
        log("approved");
      }
      if (
        ctx.signal?.aborted ||
        permissionChange.aborted ||
        this.policy.mode(id) !== mode
      ) {
        log("denied");
        return deny("Operation cancelled or permissions changed.");
      }
    });
    pi.on("tool_result", (event, ctx) => {
      if (!hosted.has(event.toolName))
        this.audit.record(
          ctx.sessionManager.getSessionId(),
          event.toolCallId,
          event.toolName,
          event.input,
          event.isError ? "failed" : "completed",
        );
    });
    pi.on("session_shutdown", (_event, ctx) => {
      const id = ctx.sessionManager.getSessionId();
      if (this.integrationRuntimes.get(id)?.api === pi) this.detach(id);
    });
  }
  detach(id: string) {
    this.integrationRuntimes.delete(id);
    this.integrationIssues.delete(id);
    this.pendingReloads.delete(id);
  }
  runtime(id: string) {
    return this.integrationRuntimes.get(id);
  }
  checkpoint(id: string) {
    this.integrationRuntimes.get(id)?.checkpoint();
  }
  busy() {
    return [...this.integrationRuntimes.values()].some(
      (runtime) => !runtime.idle(),
    );
  }
  markForReload(id: string) {
    this.pendingReloads.add(id);
  }
  needsReload(id: string) {
    return this.pendingReloads.has(id);
  }
  async reloadIdle(reload: (id: string) => Promise<unknown>) {
    for (const [id, runtime] of [...this.integrationRuntimes]) {
      this.pendingReloads.add(id);
      if (runtime.idle()) await reload(id);
    }
  }
  setResourceIssues(issues: { path?: string; message: string }[]) {
    this.resourceIssues = issues;
  }
  notify(id: string, message: string, type: string) {
    if (type === "info") return;
    const issues = this.integrationIssues.get(id) ?? [];
    if (!issues.some((issue) => issue.message === message))
      issues.push({ message });
    this.integrationIssues.set(id, issues.slice(-10));
  }
  snapshot() {
    const tools = new Map<string, { name: string; description: string }>();
    for (const runtime of this.integrationRuntimes.values())
      for (const tool of runtime.api.getAllTools()) {
        if (
          ![
            "read",
            "write",
            "edit",
            "bash",
            "powershell",
            "ls",
            "inspect_dataset",
            TODO_TOOL_NAME,
          ].includes(tool.name) &&
          !tool.name.startsWith("browser_")
        )
          tools.set(tool.name, {
            name: tool.name,
            description: tool.description,
          });
      }
    const diagnostics = [
      // Builtin plugins load as extensions, so their load failures surface here
      // too; other extension errors stay untagged and remain visible on both
      // integration tabs. Extension notifications are equally unattributable.
      ...this.resourceIssues.map((issue) => ({
        ...issue,
        source: this.pluginIssue(issue.path) ? ("plugins" as const) : undefined,
      })),
      ...[...this.integrationIssues.values()].flat(),
    ];
    return {
      tools: [...tools.values()],
      pendingReloads: this.pendingReloads.size,
      diagnostics,
    };
  }
  private pluginIssue(path?: string) {
    if (!path) return false;
    const root = join(this.integrations.agentDir, "npm");
    return path === root || path.startsWith(root + sep);
  }
}
