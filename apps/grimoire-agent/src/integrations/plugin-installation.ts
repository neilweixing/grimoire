import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join, win32 } from "node:path";

const require = createRequire(import.meta.url);
// A separate Node process gives npm the bundled Electron runtime without changing
// the Agent's environment or requiring a system Node/npm installation.
const installer = String.raw`
let input = "";
for await (const chunk of process.stdin) input += chunk;
try {
  const { sdk, agentDir, sources, command } = JSON.parse(input);
  const { DefaultPackageManager, SettingsManager } = await import(sdk);
  const manager = new DefaultPackageManager({
    cwd: agentDir, agentDir,
    settingsManager: SettingsManager.inMemory({ npmCommand: command }),
    commandOutput: "capture",
  });
  for (const source of sources) await manager.install(source);
} catch {
  process.exitCode = 1;
}
`;

export async function installPluginPackages(
  agentDir: string,
  sources: string[],
  configuredCommand?: string[],
) {
  const profile = dirname(dirname(dirname(agentDir)));
  const temp = join(profile, "tmp");
  mkdirSync(temp, { recursive: true, mode: 0o700 });
  const npmCli = join(
    dirname(require.resolve("npm/package.json")),
    "bin",
    "npm-cli.js",
  );
  const child = spawn(
    process.execPath,
    ["--input-type=module", "--eval", installer],
    {
      cwd: agentDir,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        npm_config_cache: join(profile, "cache", "npm"),
        TMPDIR: temp,
        TMP: temp,
        TEMP: temp,
      },
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["pipe", "ignore", "ignore"],
    },
  );
  const stop = () => {
    if (!child.pid) return;
    if (process.platform === "win32") {
      spawnSync(
        win32.join(
          process.env.SystemRoot || "C:\\Windows",
          "System32",
          "taskkill.exe",
        ),
        ["/PID", String(child.pid), "/T", "/F"],
        { stdio: "ignore", windowsHide: true, timeout: 5000 },
      );
      child.kill();
    } else {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }
  };
  process.once("exit", stop);
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        stop();
        reject(new Error("Plugin installation timed out"));
      }, 10 * 60_000);
      child.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once("close", (code) => {
        clearTimeout(timeout);
        code === 0
          ? resolve()
          : reject(new Error("Plugin installation failed"));
      });
      child.stdin.on("error", () => {});
      child.stdin.end(
        JSON.stringify({
          sdk: import.meta.resolve("@earendil-works/pi-coding-agent"),
          agentDir,
          sources,
          // These two packages require no install scripts; host Pi peers stay supplied by Pi.
          command: configuredCommand?.length
            ? configuredCommand
            : [
                process.execPath,
                npmCli,
                "--ignore-scripts",
                "--fetch-retries=1",
                "--fetch-timeout=30000",
              ],
        }),
      );
    });
  } finally {
    process.removeListener("exit", stop);
  }
}
