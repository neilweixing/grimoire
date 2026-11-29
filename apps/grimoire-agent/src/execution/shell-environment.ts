import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { homedir, userInfo } from "node:os";
import { win32 } from "node:path";
import { getPowerShellConfig } from "@earendil-works/pi-coding-agent";

type Options = {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  shell?: string;
  home?: string;
  timeout?: number;
  onFailure?: () => void;
};

function captureShell(
  shell: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    windows: boolean;
    timeout: number;
  },
) {
  return new Promise<{ stdout: string; cleanup: () => Promise<void> }>(
    (resolve, reject) => {
      const child = spawn(shell, args, {
        cwd: options.cwd,
        env: options.env,
        detached: !options.windows,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      const cleanup = async () => {
        if (!child.pid) return;
        if (!options.windows) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
          return;
        }
        // Kill the tree while its root still exists; killing PowerShell first
        // would prevent taskkill from locating its descendants.
        await new Promise<void>((done) => {
          let finished = false;
          const killer = spawn(
            win32.join(
              process.env.SystemRoot || "C:\\Windows",
              "System32",
              "taskkill.exe",
            ),
            ["/PID", String(child.pid), "/T", "/F"],
            { stdio: "ignore", windowsHide: true },
          );
          const finish = () => {
            if (finished) return;
            finished = true;
            clearTimeout(limit);
            child.kill("SIGKILL");
            done();
          };
          const limit = setTimeout(() => {
            killer.kill("SIGKILL");
            finish();
          }, 2000);
          killer.once("error", finish);
          killer.once("close", finish);
        });
      };
      let settled = false;
      let bytes = 0;
      const chunks: Buffer[] = [];
      const fail = async () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        await cleanup();
        child.stdout?.destroy();
        child.stderr?.destroy();
        reject(new Error("Shell environment capture failed."));
      };
      const timer = setTimeout(() => void fail(), options.timeout);
      const collect = (chunk: Buffer, stdout: boolean) => {
        if (settled) return;
        bytes += chunk.length;
        if (bytes > 1024 * 1024) void fail();
        else if (stdout) chunks.push(chunk);
      };
      child.stdout?.on("data", (chunk: Buffer) => collect(chunk, true));
      child.stderr?.on("data", (chunk: Buffer) => collect(chunk, false));
      child.once("error", () => void fail());
      child.once("exit", (code) => {
        if (code !== 0) void fail();
      });
      child.once("close", (code) => {
        if (settled) return;
        if (code !== 0) {
          void fail();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve({ stdout: Buffer.concat(chunks).toString("utf8"), cleanup });
      });
    },
  );
}

/** Resolve exported desktop shell values once, without changing the Agent environment. */
export function createShellEnvironment(options: Options = {}) {
  let pending: Promise<NodeJS.ProcessEnv> | undefined;
  return async (): Promise<NodeJS.ProcessEnv> => {
    pending ??= new Promise((resolve) => {
      const windows = (options.platform ?? process.platform) === "win32";
      const env = { ...(options.env ?? process.env) };
      const fallback = () => {
        // Startup output can contain credentials; never forward it to logs or errors.
        options.onFailure?.();
        resolve(
          windows
            ? Object.fromEntries(
                Object.entries(env).map(([key, value]) => [
                  key.toUpperCase(),
                  value,
                ]),
              )
            : env,
        );
      };
      try {
        const shell =
          options.shell ??
          (windows
            ? getPowerShellConfig().shell
            : userInfo().shell || env.SHELL || "/bin/sh");
        const marker = `GRIMOIRE_ENV_${randomBytes(16).toString("hex")}`;
        const start = `\0${marker}\0`;
        const end = `\0${marker}_END\0`;
        const command = windows
          ? [
              "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
              `[Console]::Write([string][char]0 + '${marker}' + [char]0)`,
              "[Console]::Write(([Environment]::GetEnvironmentVariables('Process') | ConvertTo-Json -Compress))",
              `[Console]::Write([string][char]0 + '${marker}_END' + [char]0)`,
            ].join("; ")
          : `/usr/bin/printf '\\0${marker}\\0'; /usr/bin/env -0; /usr/bin/printf '\\0${marker}_END\\0'`;
        const home = options.home ?? homedir();
        void captureShell(
          shell,
          windows
            ? ["-NoLogo", "-NonInteractive", "-Command", command]
            : ["-i", "-l", "-c", command],
          {
            cwd: home,
            env: { ...env, HOME: home },
            windows,
            timeout: options.timeout ?? 10_000,
          },
        ).then(async ({ stdout, cleanup }) => {
          try {
            const begin = stdout.indexOf(start);
            const finish = stdout.indexOf(end, begin + start.length);
            if (begin === -1 || finish === -1)
              throw new Error("Missing shell environment frame.");
            const payload = stdout.slice(begin + start.length, finish);
            const entries: [string, unknown][] = windows
              ? Object.entries(JSON.parse(payload))
              : payload
                  .split("\0")
                  .filter(Boolean)
                  .map((entry) => {
                    const separator = entry.indexOf("=");
                    if (separator < 1)
                      throw new Error("Invalid shell environment entry.");
                    return [
                      entry.slice(0, separator),
                      entry.slice(separator + 1),
                    ];
                  });
            const result: NodeJS.ProcessEnv = Object.create(null);
            for (const [key, value] of entries) {
              if (
                !key ||
                key.includes("=") ||
                key.includes("\0") ||
                typeof value !== "string" ||
                value.includes("\0")
              )
                throw new Error("Invalid shell environment value.");
              result[windows ? key.toUpperCase() : key] = value;
            }
            resolve(result);
          } catch {
            await cleanup();
            fallback();
          }
        }, fallback);
      } catch {
        fallback();
      }
    });
    return { ...(await pending) };
  };
}
