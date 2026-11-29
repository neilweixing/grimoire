import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";

type RuntimeReply =
  | { type: "ready"; argv: string[] }
  | { type: "finished"; violations: boolean }
  | { type: "error"; error: string };

// SRT owns process-local proxy policy and PID-based socket names. A separate
// process isolates both without changing the dependency's implementation.
const runtimeSource = String.raw`
process.once("message", async (input) => { try {
  const { SandboxManager } = await import(input.module);
  await SandboxManager.initialize(input.config, () => input.allowNetwork, false);
  const wrapped = await SandboxManager.wrapWithSandboxArgv(
    input.command, "/bin/bash", input.config, undefined,
    input.cwd, { commandId: input.commandId, commandText: input.commandText },
  );
  process.once("message", async () => {
    const violations = SandboxManager.getSandboxViolationStore()
      .getViolationsForCommand(input.commandId).length > 0;
    await SandboxManager.reset();
    process.send({ type: "finished", violations });
  });
  process.send({ type: "ready", argv: wrapped.argv });
} catch(error) { process.send({ type: "error", error: error.message }); } });
`;

export async function wrapSandboxCommand(input: {
  command: string;
  commandText: string;
  commandId: string;
  cwd: string;
  config: SandboxRuntimeConfig;
  allowNetwork: boolean;
  signal?: AbortSignal;
}) {
  input.signal?.throwIfAborted();
  const failure = new AbortController();
  const worker = spawn(process.execPath, ["--eval", runtimeSource], {
    env: {
      PATH: process.env.PATH,
      TMPDIR: tmpdir(),
      ELECTRON_RUN_AS_NODE: "1",
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let stopping = false;
  const abort = () => {
    worker.kill("SIGKILL");
  };
  input.signal?.addEventListener("abort", abort, { once: true });
  try {
    const argv = await new Promise<string[]>((resolve, reject) => {
      worker.once("message", (value) => {
        const message = value as RuntimeReply;
        if (message.type === "error") reject(new Error(message.error));
        else if (
          message.type === "ready" &&
          Array.isArray(message.argv) &&
          message.argv.every((value) => typeof value === "string")
        )
          resolve(message.argv);
        else reject(new Error("Invalid sandbox runtime response."));
      });
      worker.on("error", (error) => {
        failure.abort(error);
        reject(error);
      });
      worker.on("exit", (code) => {
        if (stopping) return;
        const error = new Error(`Sandbox runtime exited (${code}).`);
        failure.abort(error);
        reject(error);
      });
      if (input.signal?.aborted) abort();
      else
        worker.send({
          ...input,
          signal: undefined,
          module: import.meta.resolve("@anthropic-ai/sandbox-runtime"),
        });
    });
    input.signal?.throwIfAborted();
    return {
      argv,
      failure: failure.signal,
      async finish(): Promise<boolean> {
        stopping = true;
        input.signal?.removeEventListener("abort", abort);
        try {
          if (failure.signal.aborted) return false;
          return await new Promise<boolean>((resolve) => {
            const timeout = setTimeout(() => resolve(false), 2_000);
            worker.once("message", (value) => {
              const message = value as RuntimeReply;
              clearTimeout(timeout);
              resolve(
                message.type === "finished" && message.violations === true,
              );
            });
            worker.send("finish");
          });
        } finally {
          worker.kill("SIGKILL");
        }
      },
    };
  } catch (error) {
    stopping = true;
    input.signal?.removeEventListener("abort", abort);
    worker.kill("SIGKILL");
    throw error;
  }
}
