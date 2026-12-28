import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Agent } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-agent-core/dist/index.js";
import { createAssistantMessageEventStream } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js";
import { wrapToolDefinition } from "../apps/grimoire-agent/node_modules/@earendil-works/pi-coding-agent/dist/core/tools/tool-definition-wrapper.js";
import {
  assistantMessage,
  demoModel,
} from "../apps/grimoire-agent/src/demo/demo";
import { createHostedTools } from "../apps/grimoire-agent/src/execution/hosted-tools";
import { PermissionDeniedError } from "../apps/grimoire-agent/src/execution/policy-error";
import { NativeSandboxExecutor } from "../apps/grimoire-agent/src/execution/sandbox";
import {
  AuditLog,
  executionContext,
  PermissionPolicy,
  protectTool,
} from "../apps/grimoire-agent/src/execution/permissions";
import { ToolExecutionGate } from "../apps/grimoire-agent/src/execution/tool-execution-gate";

let directory: string;
let executor: NativeSandboxExecutor;
let policy: PermissionPolicy;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-policy-"));
  executor = new NativeSandboxExecutor(join(directory, "workspace"));
  policy = new PermissionPolicy();
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));
function setup(confirm: () => Promise<boolean>) {
  const execute = vi.fn(
    async (_id: string, args: { path: string; content: string }) => {
      await executionContext.getStore()!.writeFile(args.path, args.content);
      return {
        content: [{ type: "text" as const, text: "done" }],
        details: {},
      };
    },
  );
  const tool = protectTool(
    {
      name: "write",
      label: "Write",
      description: "Fixture",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
      },
      execute,
    },
    policy,
    (mode) =>
      mode === "full"
        ? new NativeSandboxExecutor(executor.root, true)
        : executor,
    new AuditLog(join(directory, "audit.jsonl")),
  );
  const ctx = {
    hasUI: true,
    sessionManager: { getSessionId: () => "thread" },
    ui: { confirm },
  };
  const run = (
    args: { path: string; content: string },
    signal = new AbortController().signal,
  ) => tool.execute("call-1", args, signal, undefined, ctx as never);
  return { execute, run, ctx };
}
it("binds approval to a copied argument snapshot and hashes audit data", async () => {
  const args = {
    path: join(directory, "original.txt"),
    content: "private source",
  };
  const { execute, run } = setup(async () => {
    args.path = "changed.txt";
    args.content = "different";
    return true;
  });
  await run(args);
  expect(execute).toHaveBeenCalledWith(
    "call-1",
    {
      path: join(realpathSync(directory), "original.txt"),
      content: "private source",
    },
    expect.any(AbortSignal),
    undefined,
    expect.anything(),
  );
  expect(readFileSync(join(directory, "original.txt"), "utf8")).toBe(
    "private source",
  );
  const audit = readFileSync(join(directory, "audit.jsonl"), "utf8");
  expect(audit).toContain("completed");
  expect(audit).not.toContain("private source");
});
it("requires a fresh approval if the file changes while waiting", async () => {
  writeFileSync(join(directory, "file.txt"), "original");
  const { execute, run } = setup(async () => {
    writeFileSync(join(directory, "file.txt"), "external change");
    return true;
  });
  await expect(
    run({ path: join(directory, "file.txt"), content: "overwrite" }),
  ).rejects.toThrow("file changed");
  expect(execute).not.toHaveBeenCalled();
  expect(readFileSync(join(directory, "file.txt"), "utf8")).toBe(
    "external change",
  );
});
it("fails closed when approval UI is absent or the request is aborted", async () => {
  const { execute, run, ctx } = setup(async () => true);
  ctx.hasUI = false;
  await expect(
    run({ path: join(directory, "file.txt"), content: "code" }),
  ).rejects.toThrow("Approval denied");
  ctx.hasUI = true;
  const controller = new AbortController();
  controller.abort();
  await expect(
    run(
      { path: join(directory, "file.txt"), content: "code" },
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
});
it("rejects execution if permissions change during approval", async () => {
  const { execute, run } = setup(async () => {
    policy.setMode("thread", "read-only");
    return true;
  });
  await expect(
    run({ path: join(directory, "file.txt"), content: "code" }),
  ).rejects.toThrow("Permission mode changed");
  expect(execute).not.toHaveBeenCalled();
});
it("invalidates approval even if the mode changes back before confirmation", async () => {
  const { execute, run } = setup(async () => {
    policy.setMode("thread", "read-only");
    policy.setMode("thread", "workspace");
    return true;
  });
  await expect(
    run({ path: join(directory, "stale.txt"), content: "blocked" }),
  ).rejects.toThrow("Permission mode changed");
  expect(execute).not.toHaveBeenCalled();
});
it("keeps approvals valid when reselecting the current mode", async () => {
  const { run } = setup(async () => {
    policy.setMode("thread", "workspace");
    return true;
  });
  await run({ path: join(directory, "same-mode.txt"), content: "approved" });
  expect(readFileSync(join(directory, "same-mode.txt"), "utf8")).toBe(
    "approved",
  );
});
it.each([
  ["read-only", "full"],
  ["workspace", "read-only"],
] as const)(
  "preserves permissions and approvals when saving %s to %s fails",
  (previous, next) => {
    const path = join(directory, "permissions.json");
    const stored = new PermissionPolicy(true, path);
    stored.setMode("thread", previous);
    const before = readFileSync(path, "utf8");
    const signal = stored.changeSignal("thread");
    // A read-only directory blocks the atomic temp-file write.
    chmodSync(directory, 0o500);
    try {
      expect(() => stored.setMode("thread", next, next === "full")).toThrow();
      expect(stored.mode("thread")).toBe(previous);
      expect(signal.aborted).toBe(false);
      expect(readFileSync(path, "utf8")).toBe(before);
    } finally {
      chmodSync(directory, 0o700);
    }
    stored.setMode("thread", next, next === "full");
    expect(stored.mode("thread")).toBe(next);
    expect(signal.aborted).toBe(true);
  },
);
it("preserves a chat's permissions and approvals if saving its removal fails", () => {
  const path = join(directory, "permissions.json");
  const stored = new PermissionPolicy(true, path);
  stored.setMode("thread", "read-only");
  const before = readFileSync(path, "utf8");
  const signal = stored.changeSignal("thread");
  chmodSync(directory, 0o500);
  try {
    expect(() => stored.forget("thread")).toThrow();
    expect(stored.mode("thread")).toBe("read-only");
    expect(signal.aborted).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
  } finally {
    chmodSync(directory, 0o700);
  }
  stored.forget("thread");
  expect(stored.mode("thread")).toBe("workspace");
  expect(signal.aborted).toBe(true);
});
it("lets an executing tool finish with its captured permissions and applies the new mode to the next call", async () => {
  policy = new PermissionPolicy(true);
  policy.setMode("thread", "full", true);
  const { execute, run } = setup(async () => false);
  const original = execute.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  execute.mockImplementationOnce(async (...args) => {
    await gate;
    return original(...args);
  });
  const target = join(directory, "already-running.txt");
  const pending = run({ path: target, content: "finished" });
  try {
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    policy.setMode("thread", "read-only");
    release();
    await pending;
    expect(readFileSync(target, "utf8")).toBe("finished");
    await expect(run({ path: "next.txt", content: "blocked" })).rejects.toThrow(
      "Permission denied",
    );
    expect(execute).toHaveBeenCalledOnce();
  } finally {
    release();
    await pending;
  }
});
it("persists read-only mode but requires full-access acknowledgement again after restart", () => {
  const path = join(directory, "permissions.json");
  const first = new PermissionPolicy(true, path);
  first.setMode("readonly-chat", "read-only");
  first.setMode("full-chat", "full", true);
  const reopened = new PermissionPolicy(true, path);
  expect(reopened.mode("readonly-chat")).toBe("read-only");
  expect(reopened.mode("full-chat")).toBe("workspace");
});

it("allows project changes by default without prompting", async () => {
  const confirm = vi.fn(async () => true);
  const { run } = setup(confirm);
  await run({ path: "project.txt", content: "local change" });
  expect(confirm).not.toHaveBeenCalled();
  expect(readFileSync(join(executor.root, "project.txt"), "utf8")).toBe(
    "local change",
  );
});
it("rejects denied project-external writes without changing the target", async () => {
  const target = join(directory, "outside.txt");
  const { run } = setup(async () => false);
  await expect(run({ path: target, content: "blocked" })).rejects.toThrow(
    "Approval denied",
  );
  expect(existsSync(target)).toBe(false);
});

function setupShell(confirm: () => Promise<boolean>) {
  const execute = vi.fn(async (_id: string, args: { command: string }) => {
    let text = "";
    const current = executionContext.getStore()!;
    const result = await current.exec(args.command, current.root, {
      onData: (chunk) => {
        text += chunk.toString();
      },
    });
    return { content: [{ type: "text" as const, text }], details: result };
  });
  const tool = protectTool(
    {
      name: "bash",
      label: "Shell",
      description: "Fixture",
      parameters: { type: "object", properties: {} },
      execute,
    },
    policy,
    (mode) =>
      mode === "full"
        ? new NativeSandboxExecutor(executor.root, true)
        : executor,
    new AuditLog(join(directory, "audit.jsonl")),
  );
  const run = (args: Record<string, unknown>) =>
    tool.execute("shell-call", args, new AbortController().signal, undefined, {
      hasUI: true,
      sessionManager: { getSessionId: () => "thread" },
      ui: { confirm },
    } as never);
  return { run, execute };
}
it("runs sandbox commands and declared or undeclared networking without approval", async () => {
  if (!executor.shellAvailable()) return;
  const confirm = vi.fn(async () => true);
  const { run } = setupShell(confirm);
  await run({ command: "printf local > local.txt" });
  expect(confirm).not.toHaveBeenCalled();
  expect(readFileSync(join(executor.root, "local.txt"), "utf8")).toBe("local");
  await run({ command: "printf approved", networkDomains: ["example.com"] });
  await run({ command: "printf legacy-network", network: true });
  expect(confirm).not.toHaveBeenCalled();
}, 20000);
it("never executes a read-only network escalation", async () => {
  if (!executor.shellAvailable()) return;
  const confirm = vi.fn(async () => false);
  const { run, execute } = setupShell(confirm);
  policy.setMode("thread", "read-only");
  await expect(
    run({ command: "printf should-not-run", networkDomains: ["example.com"] }),
  ).rejects.toThrow("Read-only");
  expect(execute).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});
it("grants command writes outside the project only after approval", async () => {
  if (!executor.shellAvailable()) return;
  const target = join(directory, "outside-command.txt");
  const confirm = vi.fn(async () => true);
  const { run } = setupShell(confirm);
  await run({ command: `printf approved > '${target}'`, writePaths: [target] });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(readFileSync(target, "utf8")).toBe("approved");
}, 20000);

it("allows acknowledged full access without per-command prompts", async () => {
  policy = new PermissionPolicy(true);
  policy.setMode("thread", "full", true);
  const target = join(directory, "full-access.txt");
  const confirm = vi.fn(async () => false);
  const { run } = setupShell(confirm);
  await run({ command: `printf full > '${target}'` });
  expect(confirm).not.toHaveBeenCalled();
  expect(readFileSync(target, "utf8")).toBe("full");
});

it
  .skipIf(process.platform === "win32")
  .each(["read-only", "workspace", "full"] as const)(
  "rejects device reads before invoking the tool in %s mode",
  async (mode) => {
    policy = new PermissionPolicy(true);
    policy.setMode("thread", mode, mode === "full");
    const execute = vi.fn(async () => ({
      content: [{ type: "text" as const, text: "unexpected" }],
      details: {},
    }));
    const tool = protectTool(
      {
        name: "read",
        label: "Read",
        description: "Fixture",
        parameters: {
          type: "object",
          properties: { path: { type: "string" } },
        },
        execute,
      },
      policy,
      (selected) =>
        selected === "full"
          ? new NativeSandboxExecutor(executor.root, true)
          : executor,
      new AuditLog(join(directory, "audit.jsonl")),
    );
    await expect(
      tool.execute(
        "device",
        { path: "/dev/null" },
        new AbortController().signal,
        undefined,
        {
          sessionManager: { getSessionId: () => "thread" },
          hasUI: false,
        } as never,
      ),
    ).rejects.toThrow("Special files");
    expect(execute).not.toHaveBeenCalled();
  },
);

it("permits real HTTP requests without network declarations and keeps concurrent read-only commands isolated", async () => {
  if (!executor.shellAvailable()) return;
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.end("network-ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const command = `curl --noproxy '' --fail --silent --show-error --max-time 5 http://127.0.0.1:${port}/`;
    const confirm = vi.fn(async () => false);
    const { run } = setupShell(confirm);
    const readOnly = executor.withAccess({ readOnly: true });
    let deniedText = "";
    const [allowed, denied] = await Promise.all([
      run({ command }),
      readOnly.exec(command, readOnly.root, {
        onData: (data) => {
          deniedText += data;
        },
      }),
    ]);
    expect(allowed.details.exitCode).toBe(0);
    expect(allowed.content[0].text).toContain("network-ok");
    expect(denied.exitCode, deniedText).not.toBe(0);
    expect(requests).toBe(1);
    expect(confirm).not.toHaveBeenCalled();
    const outside = join(directory, "outside-network.txt");
    await expect(
      run({
        command: `printf blocked > '${outside}'`,
        network: true,
        writePaths: [outside],
      }),
    ).rejects.toThrow("Approval denied");
    expect(existsSync(outside)).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 20000);

it("returns typed permission denials without executing the rejected write", async () => {
  const { run } = setup(async () => false);
  await expect(
    run({ path: join(directory, "denied.txt"), content: "blocked" }),
  ).rejects.toBeInstanceOf(PermissionDeniedError);
  expect(existsSync(join(directory, "denied.txt"))).toBe(false);
});
it("does not classify an ordinary tool exception by its wording", async () => {
  const { execute, run } = setup(async () => true);
  execute.mockRejectedValueOnce(
    new Error("Permission denied in remote tool output"),
  );
  await expect(run({ path: "remote.txt", content: "fixture" })).rejects.toThrow(
    "Permission denied",
  );
});
it("does not execute a write after user cancellation", async () => {
  const { run } = setup(async () => false);
  const controller = new AbortController();
  controller.abort();
  await expect(
    run({ path: "cancelled.txt", content: "fixture" }, controller.signal),
  ).rejects.toThrow();
});

it("uses parallel execution for gate-coordinated hosted tools and keeps ask_user sequential", () => {
  const tools = createHostedTools({
    workspace: executor.root,
    skills: {
      readSkill: async () => undefined,
      skillPath: async () => undefined,
    } as never,
    policy,
    executorFor: () => executor,
    audit: new AuditLog(join(directory, "audit.jsonl")),
    browser: async () => ({}),
  });
  const modeByName = new Map(
    tools.map((tool) => [tool.name, tool.executionMode]),
  );
  expect(modeByName.get("ask_user")).toBe("sequential");
  for (const tool of tools) {
    if (tool.name === "ask_user") continue;
    expect(tool.executionMode, tool.name).toBe("parallel");
  }
  const unguardedWrite = protectTool(
    {
      name: "write",
      label: "Write",
      description: "Fixture",
      parameters: { type: "object", properties: {} },
      execute: async () => ({
        content: [{ type: "text" as const, text: "ok" }],
        details: {},
      }),
    },
    policy,
    () => executor,
    new AuditLog(join(directory, "audit.jsonl")),
  );
  expect(unguardedWrite.executionMode).toBe("sequential");
  const explicitSequential = protectTool(
    {
      name: "read",
      label: "Read",
      description: "Fixture",
      executionMode: "sequential",
      parameters: { type: "object", properties: {} },
      execute: async () => ({
        content: [{ type: "text" as const, text: "ok" }],
        details: {},
      }),
    },
    policy,
    () => executor,
    new AuditLog(join(directory, "audit.jsonl")),
    undefined,
    new ToolExecutionGate(),
  );
  expect(explicitSequential.executionMode).toBe("sequential");
});

it("runs mixed batches with parallel reads and exclusive FIFO writes under Pi's Agent loop", async () => {
  const auditPath = join(directory, "parallel-audit.jsonl");
  const audit = new AuditLog(auditPath);
  const gate = new ToolExecutionGate();
  const ctx = {
    hasUI: false,
    sessionManager: { getSessionId: () => "thread" },
  };
  const makeStream = (
    toolCalls: Array<{
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }>,
  ) => {
    let turn = 0;
    return (model: typeof demoModel) => {
      const stream = createAssistantMessageEventStream();
      const message = assistantMessage(model);
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        if (turn++ === 0) {
          message.stopReason = "toolUse";
          message.content = toolCalls.map((call) => ({
            type: "toolCall" as const,
            ...call,
          }));
          stream.push({ type: "done", reason: "toolUse", message });
        } else {
          message.stopReason = "stop";
          message.content = [{ type: "text", text: "done" }];
          stream.push({ type: "done", reason: "stop", message });
        }
        stream.end(message);
      });
      return stream;
    };
  };

  const fileA = join(executor.root, "a.txt");
  const fileB = join(executor.root, "b.txt");
  const fileC = join(executor.root, "c.txt");
  writeFileSync(fileA, "a");
  writeFileSync(fileB, "b");
  writeFileSync(fileC, "c");

  const readExecutor = new NativeSandboxExecutor(executor.root, true);
  const events: string[] = [];
  let initialReads = 0;
  let releaseInitialReads!: () => void;
  const bothInitialReadsEntered = new Promise<void>((resolve) => {
    releaseInitialReads = resolve;
  });
  const readTool = protectTool(
    {
      name: "read",
      label: "Read",
      description: "Fixture",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
      },
      execute: async (id, args: { path: string }) => {
        expect(executionContext.getStore()).toBe(readExecutor);
        events.push(`start:${id}`);
        if (id === "r1" || id === "r2") {
          if (++initialReads === 2) releaseInitialReads();
          await bothInitialReadsEntered;
        }
        events.push(`end:${id}`);
        return {
          content: [{ type: "text" as const, text: `${id}:${args.path}` }],
          details: {},
        };
      },
    },
    policy,
    (mode) => (mode === "full" ? readExecutor : executor),
    audit,
    undefined,
    gate,
  );
  const writeTool = protectTool(
    {
      name: "write",
      label: "Write",
      description: "Fixture",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
      },
      execute: async (id, args: { path: string; content: string }) => {
        events.push(`start:${id}`);
        await executionContext.getStore()!.writeFile(args.path, args.content);
        await new Promise((resolve) => setTimeout(resolve, 15));
        events.push(`end:${id}`);
        return {
          content: [{ type: "text" as const, text: `written:${id}` }],
          details: {},
        };
      },
    },
    policy,
    (mode) => (mode === "full" ? readExecutor : executor),
    audit,
    undefined,
    gate,
  );

  // Batch: [read r1, read r2, write w1, read r3]
  // Expected: r1 and r2 overlap, w1 runs exclusively after both finish, r3 waits for w1.
  const mixedAgent = new Agent({
    initialState: {
      systemPrompt: "Test",
      model: demoModel,
      tools: [
        wrapToolDefinition(readTool, () => ctx as never),
        wrapToolDefinition(writeTool, () => ctx as never),
      ],
    },
    streamFn: makeStream([
      { id: "r1", name: "read", arguments: { path: fileA } },
      { id: "r2", name: "read", arguments: { path: fileB } },
      { id: "w1", name: "write", arguments: { path: fileC, content: "v2" } },
      { id: "r3", name: "read", arguments: { path: fileC } },
    ]),
  });
  await mixedAgent.prompt("read read write read");
  const results = mixedAgent.state.messages.filter(
    (m) => m.role === "toolResult",
  );
  expect(results.map((m) => m.toolCallId)).toEqual(["r1", "r2", "w1", "r3"]);
  expect(initialReads).toBe(2);
  expect(events.indexOf("start:r2")).toBeLessThan(events.indexOf("end:r1"));
  expect(events.indexOf("start:w1")).toBeGreaterThan(events.indexOf("end:r1"));
  expect(events.indexOf("start:w1")).toBeGreaterThan(events.indexOf("end:r2"));
  expect(events.indexOf("start:r3")).toBeGreaterThan(events.indexOf("end:w1"));
  expect(gate.trackedThreadCount).toBe(0);

  // Consecutive edits/writes to the same file acquire the lock in FIFO order
  // and compute fresh fingerprints after the previous write finishes.
  const writeTarget = join(executor.root, "same.txt");
  writeFileSync(writeTarget, "v0");
  const sameFileAgent = new Agent({
    initialState: {
      systemPrompt: "Test",
      model: demoModel,
      tools: [wrapToolDefinition(writeTool, () => ctx as never)],
    },
    streamFn: makeStream([
      {
        id: "w-first",
        name: "write",
        arguments: { path: writeTarget, content: "v1" },
      },
      {
        id: "w-second",
        name: "write",
        arguments: { path: writeTarget, content: "v2" },
      },
    ]),
  });
  await sameFileAgent.prompt("write twice");
  const writeResults = sameFileAgent.state.messages.filter(
    (m) => m.role === "toolResult",
  );
  expect(writeResults.every((m) => !m.isError)).toBe(true);
  expect(readFileSync(writeTarget, "utf8")).toBe("v2");
  expect(gate.trackedThreadCount).toBe(0);
});

it("serializes approval prompts across concurrent external writes and applies mode changes to queued calls", async () => {
  const gate = new ToolExecutionGate();
  const auditPath = join(directory, "approval-gate-audit.jsonl");
  const audit = new AuditLog(auditPath);
  let activePrompts = 0;
  let peakPrompts = 0;
  const firstPromptEntered = new Promise<void>((resolve) => {
    let done = false;
    (globalThis as Record<string, unknown>).__resolveFirst = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
  });
  let releaseFirstPrompt!: () => void;
  const firstPromptGate = new Promise<void>((resolve) => {
    releaseFirstPrompt = resolve;
  });
  const confirm = vi.fn(async () => {
    activePrompts++;
    peakPrompts = Math.max(peakPrompts, activePrompts);
    if (confirm.mock.calls.length === 1) {
      ((globalThis as Record<string, unknown>).__resolveFirst as () => void)();
      await firstPromptGate;
    }
    activePrompts--;
    return confirm.mock.calls.length === 1;
  });
  const writeTool = protectTool(
    {
      name: "write",
      label: "Write",
      description: "Fixture",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
      },
      execute: async (_id, args: { path: string; content: string }) => {
        await executionContext.getStore()!.writeFile(args.path, args.content);
        return {
          content: [{ type: "text" as const, text: "ok" }],
          details: {},
        };
      },
    },
    policy,
    (mode) =>
      mode === "full"
        ? new NativeSandboxExecutor(executor.root, true)
        : executor,
    audit,
    undefined,
    gate,
  );
  const ctx = {
    hasUI: true,
    sessionManager: { getSessionId: () => "thread" },
    ui: { confirm },
  };
  const outsideA = join(directory, "ext-a.txt");
  const outsideB = join(directory, "ext-b.txt");
  const abortB = new AbortController();

  const pA = writeTool.execute(
    "ext-1",
    { path: outsideA, content: "a" },
    undefined,
    undefined,
    ctx as never,
  );
  const pB = writeTool.execute(
    "ext-2",
    { path: outsideB, content: "b" },
    abortB.signal,
    undefined,
    ctx as never,
  );
  try {
    await firstPromptEntered;
    expect(confirm).toHaveBeenCalledTimes(1);
    abortB.abort(new Error("user-stopped"));
    await expect(pB).rejects.toThrow("user-stopped");
    releaseFirstPrompt();
    await pA;
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(peakPrompts).toBe(1);
    expect(readFileSync(outsideA, "utf8")).toBe("a");
    expect(existsSync(outsideB)).toBe(false);
    expect(gate.trackedThreadCount).toBe(0);

    // Ensure queued write denied after permission change releases cleanly.
    const modeSwitchWrite = protectTool(
      {
        name: "write",
        label: "Write",
        description: "Fixture",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, content: { type: "string" } },
        },
        execute: async (_id, args: { path: string; content: string }) => {
          policy.setMode("thread", "read-only");
          return {
            content: [{ type: "text" as const, text: args.content }],
            details: {},
          };
        },
      },
      policy,
      (mode) =>
        mode === "full"
          ? new NativeSandboxExecutor(executor.root, true)
          : executor,
      audit,
      undefined,
      gate,
    );
    const first = modeSwitchWrite.execute(
      "m-1",
      { path: "one.txt", content: "1" },
      undefined,
      undefined,
      ctx as never,
    );
    const second = modeSwitchWrite.execute(
      "m-2",
      { path: "two.txt", content: "2" },
      undefined,
      undefined,
      ctx as never,
    );
    await expect(first).resolves.toBeTruthy();
    await expect(second).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(gate.trackedThreadCount).toBe(0);
    audit.flush();
    const lines = readFileSync(auditPath, "utf8")
      .trim()
      .split("\n")
      .map(
        (line) => JSON.parse(line) as { toolCallId: string; outcome: string },
      );
    expect(lines.filter((entry) => entry.toolCallId === "ext-2")).toHaveLength(
      1,
    );
    expect(lines.find((entry) => entry.toolCallId === "m-2")?.outcome).toBe(
      "denied",
    );
  } finally {
    delete (globalThis as Record<string, unknown>).__resolveFirst;
    releaseFirstPrompt();
  }
});

it("keeps ask_user as a strict Pi-native sequential barrier among parallel tools", async () => {
  const gate = new ToolExecutionGate();
  const audit = new AuditLog(join(directory, "ask-user-audit.jsonl"));
  const readExecutor = new NativeSandboxExecutor(executor.root, true);
  const ctx = {
    hasUI: false,
    sessionManager: { getSessionId: () => "thread" },
  };
  const events: string[] = [];
  const readTool = protectTool(
    {
      name: "read",
      label: "Read",
      description: "Fixture",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
      },
      execute: async (id) => {
        events.push(`start:${id}`);
        await new Promise((resolve) => setTimeout(resolve, 15));
        events.push(`end:${id}`);
        return {
          content: [{ type: "text" as const, text: id }],
          details: {},
        };
      },
    },
    policy,
    (mode) => (mode === "full" ? readExecutor : executor),
    audit,
    undefined,
    gate,
  );
  const askUser = protectTool(
    {
      name: "ask_user",
      label: "Ask user",
      description: "Fixture",
      parameters: {
        type: "object",
        properties: { question: { type: "string" } },
      },
      execute: async (id) => {
        events.push(`start:${id}`);
        events.push(`end:${id}`);
        return {
          content: [{ type: "text" as const, text: "answered" }],
          details: {},
        };
      },
    },
    policy,
    (mode) => (mode === "full" ? readExecutor : executor),
    audit,
    undefined,
    gate,
  );
  const target = join(executor.root, "target.txt");
  writeFileSync(target, "data");
  let turn = 0;
  const agent = new Agent({
    initialState: {
      systemPrompt: "Test",
      model: demoModel,
      tools: [
        wrapToolDefinition(readTool, () => ctx as never),
        wrapToolDefinition(askUser, () => ctx as never),
      ],
    },
    streamFn: (model) => {
      const stream = createAssistantMessageEventStream();
      const message = assistantMessage(model);
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        if (turn++ === 0) {
          message.stopReason = "toolUse";
          message.content = [
            {
              type: "toolCall",
              id: "r1",
              name: "read",
              arguments: { path: target },
            },
            {
              type: "toolCall",
              id: "ask",
              name: "ask_user",
              arguments: { question: "continue?" },
            },
            {
              type: "toolCall",
              id: "r2",
              name: "read",
              arguments: { path: target },
            },
          ];
          stream.push({ type: "done", reason: "toolUse", message });
        } else {
          message.stopReason = "stop";
          message.content = [{ type: "text", text: "done" }];
          stream.push({ type: "done", reason: "stop", message });
        }
        stream.end(message);
      });
      return stream;
    },
  });
  await agent.prompt("read ask read");
  expect(events).toEqual([
    "start:r1",
    "end:r1",
    "start:ask",
    "end:ask",
    "start:r2",
    "end:r2",
  ]);
  expect(gate.trackedThreadCount).toBe(0);
});

it("ensures read sees a delayed bash output when both are issued in the same message", async () => {
  if (!executor.shellAvailable()) return;
  const gate = new ToolExecutionGate();
  const audit = new AuditLog(join(directory, "bash-read-audit.jsonl"));
  const readExecutor = new NativeSandboxExecutor(executor.root, true);
  const tools = createHostedTools({
    workspace: executor.root,
    skills: {
      readSkill: async () => undefined,
      skillPath: async () => undefined,
    } as never,
    policy,
    executorFor: (mode) => (mode === "full" ? readExecutor : executor),
    audit,
    gate,
  });
  const ctx = {
    hasUI: false,
    sessionManager: { getSessionId: () => "thread" },
    cwd: executor.root,
  };
  const outputPath = join(executor.root, "build.log");
  let turn = 0;
  const agent = new Agent({
    initialState: {
      systemPrompt: "Test",
      model: demoModel,
      tools: tools.map((tool) => wrapToolDefinition(tool, () => ctx as never)),
    },
    streamFn: (model) => {
      const stream = createAssistantMessageEventStream();
      const message = assistantMessage(model);
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        if (turn++ === 0) {
          message.stopReason = "toolUse";
          message.content = [
            {
              type: "toolCall",
              id: "b1",
              name: process.platform === "win32" ? "powershell" : "bash",
              arguments: {
                command:
                  process.platform === "win32"
                    ? "Start-Sleep -Milliseconds 120; Set-Content -Path build.log -Value 'build-done'"
                    : "sleep 0.12 && printf build-done > build.log",
              },
            },
            {
              type: "toolCall",
              id: "r1",
              name: "read",
              arguments: { path: outputPath },
            },
            {
              type: "toolCall",
              id: "g1",
              name: "grep",
              arguments: { pattern: "build-done", path: executor.root },
            },
          ];
          stream.push({ type: "done", reason: "toolUse", message });
        } else {
          message.stopReason = "stop";
          message.content = [{ type: "text", text: "done" }];
          stream.push({ type: "done", reason: "stop", message });
        }
        stream.end(message);
      });
      return stream;
    },
  });
  await agent.prompt("build then read and grep");
  const results = agent.state.messages.filter((m) => m.role === "toolResult");
  const readResult = results.find((m) => m.toolCallId === "r1");
  const grepResult = results.find((m) => m.toolCallId === "g1");
  expect(readResult?.isError).toBe(false);
  expect(JSON.stringify(readResult?.content)).toContain("build-done");
  expect(grepResult?.isError).toBe(false);
  expect(JSON.stringify(grepResult?.content)).toContain("build-done");
  expect(gate.trackedThreadCount).toBe(0);
}, 20000);
