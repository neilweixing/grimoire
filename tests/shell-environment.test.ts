import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createShellEnvironment } from "../apps/grimoire-agent/src/execution/shell-environment";

vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
const roots: string[] = [];
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "grimoire-shell-environment-"));
  roots.push(root);
  return root;
};
afterEach(() => {
  vi.mocked(spawn).mockClear();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

it.skipIf(!existsSync("/bin/zsh"))(
  "reads exported login and interactive zsh values without changing the parent environment",
  async () => {
    const home = fixture();
    writeFileSync(
      join(home, ".zprofile"),
      "export LOGIN_FIXTURE='from login'\n",
    );
    writeFileSync(
      join(home, ".zshrc"),
      "printf 'startup banner\\n'\nexport CUSTOMER_CUSTOM_NAME='value with = and $literal'\nexport MULTILINE_FIXTURE='first\nsecond'\nPRIVATE_SHELL_LOCAL='not exported'\n",
    );
    const get = createShellEnvironment({
      shell: "/bin/zsh",
      home,
      env: { PATH: "/usr/bin:/bin", HOME: home, ZDOTDIR: home },
    });
    const [first, second] = await Promise.all([get(), get()]);
    expect(first).toMatchObject({
      LOGIN_FIXTURE: "from login",
      CUSTOMER_CUSTOM_NAME: "value with = and $literal",
      MULTILINE_FIXTURE: "first\nsecond",
    });
    expect(first.PRIVATE_SHELL_LOCAL).toBeUndefined();
    expect(second).toEqual(first);
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(1);
    expect(process.env.CUSTOMER_CUSTOM_NAME).toBeUndefined();
  },
);

it.skipIf(!existsSync("/bin/bash"))(
  "uses the selected shell's own startup files instead of assuming zsh",
  async () => {
    const home = fixture();
    writeFileSync(
      join(home, ".bash_profile"),
      "export BASH_PROFILE_FIXTURE=loaded\n",
    );
    const get = createShellEnvironment({
      shell: "/bin/bash",
      home,
      env: { PATH: "/usr/bin:/bin", HOME: home },
    });
    expect((await get()).BASH_PROFILE_FIXTURE).toBe("loaded");
  },
);

it("captures Windows PowerShell profile output as UTF-8 JSON and folds variable-name casing", async () => {
  const home = fixture();
  vi.mocked(spawn).mockImplementationOnce(((file, args, _options) => {
    expect(file).toBe("powershell.exe");
    expect(args).not.toContain("-NoProfile");
    expect(args).not.toContain("Bypass");
    const script = args!.at(-1) as string;
    const marker = /GRIMOIRE_ENV_[a-f0-9]+/.exec(script)![0];
    expect(script).toContain("OutputEncoding");
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    queueMicrotask(() => {
      child.stdout.end(
        `banner\n\0${marker}\0${JSON.stringify({
          Path: "C:\\客户工具;C:\\Windows",
          Customer_Value: "first\nsecond = $literal",
        })}\0${marker}_END\0logout`,
      );
      child.emit("close", 0);
    });
    return child as ChildProcess;
  }) as typeof spawn);
  const env = await createShellEnvironment({
    platform: "win32",
    shell: "powershell.exe",
    home,
    env: { PATH: "stale", CUSTOMER_VALUE: "old" },
  })();
  expect(env.PATH).toBe("C:\\客户工具;C:\\Windows");
  expect(env.CUSTOMER_VALUE).toBe("first\nsecond = $literal");
  expect(env.Path).toBeUndefined();
});

it.skipIf(process.platform !== "win32")(
  "reads the real Windows PowerShell process environment",
  async () => {
    const value = "Windows fixture 中文 = $literal";
    const onFailure = vi.fn();
    const get = createShellEnvironment({
      env: { ...process.env, GRIMOIRE_WINDOWS_ENV_FIXTURE: value },
      onFailure,
    });
    expect((await get()).GRIMOIRE_WINDOWS_ENV_FIXTURE).toBe(value);
    expect(onFailure).not.toHaveBeenCalled();
  },
);

it("waits for Windows tree termination before killing the root or returning fallback", async () => {
  const root = Object.assign(new EventEmitter(), {
    pid: 123,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
  const killer = Object.assign(new EventEmitter(), { kill: vi.fn() });
  vi.mocked(spawn)
    .mockImplementationOnce(() => root as unknown as ChildProcess)
    .mockImplementationOnce(() => killer as unknown as ChildProcess);
  const onFailure = vi.fn();
  const pending = createShellEnvironment({
    platform: "win32",
    shell: "powershell.exe",
    home: fixture(),
    env: { HOST_FIXTURE: "retained" },
    timeout: 10,
    onFailure,
  })();
  await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
  const [file, args] = vi.mocked(spawn).mock.calls[1]!;
  expect(String(file)).toMatch(/System32[\\/]taskkill\.exe$/);
  expect(args).toEqual(["/PID", "123", "/T", "/F"]);
  expect(root.kill).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
  killer.emit("close", 0);
  expect(await pending).toEqual({ HOST_FIXTURE: "retained" });
  expect(root.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
  expect(onFailure).toHaveBeenCalledOnce();
});

it.skipIf(process.platform !== "win32")(
  "terminates actual Windows PowerShell descendants on timeout",
  async () => {
    const home = fixture();
    const entry = join(home, "child.cjs");
    writeFileSync(
      entry,
      `const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(join(home, "grandchild.pid"))}, String(child.pid));
writeFileSync(${JSON.stringify(join(home, "child.pid"))}, String(process.pid));
setInterval(() => {}, 1000);
`,
    );
    const actual =
      await vi.importActual<typeof import("node:child_process")>(
        "node:child_process",
      );
    vi.mocked(spawn).mockImplementationOnce(((file, args, options) => {
      const command = `& '${process.execPath.replace(/'/g, "''")}' '${entry.replace(/'/g, "''")}'; ${args!.at(-1)}`;
      return actual.spawn(file, [...args!.slice(0, -1), command], options);
    }) as typeof spawn);
    const pids: number[] = [];
    try {
      const onFailure = vi.fn();
      await createShellEnvironment({
        home,
        timeout: 5000,
        onFailure,
      })();
      expect(onFailure).toHaveBeenCalledOnce();
      for (const name of ["child.pid", "grandchild.pid"])
        pids.push(Number(readFileSync(join(home, name), "utf8")));
      expect(pids.every((pid) => Number.isInteger(pid) && pid > 0)).toBe(true);
      await vi.waitFor(() => {
        for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
      });
    } finally {
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
  },
  15000,
);

it("falls back without exposing shell output when startup fails", async () => {
  const warn = vi.fn();
  const home = fixture();
  vi.mocked(spawn).mockImplementationOnce(((_file, _args, _options) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    queueMicrotask(() => {
      child.stdout.write("private stdout");
      child.stderr.write("private stderr");
      child.emit("error", new Error("sensitive profile output"));
    });
    return child as ChildProcess;
  }) as typeof spawn);
  const base = { PATH: "/usr/bin:/bin", HOST_FIXTURE: "retained" };
  const get = createShellEnvironment({
    env: base,
    home,
    shell: "/bin/sh",
    onFailure: warn,
  });
  expect(await get()).toEqual(base);
  expect(await get()).toEqual(base);
  expect(warn).toHaveBeenCalledExactlyOnceWith();
});

it.skipIf(!existsSync("/bin/zsh")).each([
  ["timeout", "wait", 500],
  ["output limit", "/usr/bin/head -c 1100000 /dev/zero; wait", 5000],
  ["invalid output", "exit 0", 5000],
] as const)(
  "terminates startup children and grandchildren before returning a %s fallback",
  async (_reason, ending, timeout) => {
    const home = fixture();
    writeFileSync(
      join(home, ".zshrc"),
      `/bin/sh -c 'sleep 30 & printf "%s" "$!" > "$HOME/grandchild.pid"; wait' >/dev/null 2>&1 &
printf "%s" "$!" > "$HOME/child.pid"
while [ ! -f "$HOME/grandchild.pid" ]; do sleep 0.01; done
${ending}
`,
    );
    const env = { PATH: "/usr/bin:/bin", HOME: home, ZDOTDIR: home };
    const alive = (pid: number) => {
      try {
        return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], {
          encoding: "utf8",
        })
          .trim()
          .startsWith("Z");
      } catch {
        return false;
      }
    };
    const pids: number[] = [];
    try {
      const get = createShellEnvironment({
        shell: "/bin/zsh",
        home,
        env,
        timeout,
      });
      expect(await get()).toEqual(env);
      for (const name of ["child.pid", "grandchild.pid"])
        pids.push(Number(readFileSync(join(home, name), "utf8")));
      expect(pids.every((pid) => Number.isInteger(pid) && pid > 0)).toBe(true);
      await vi.waitFor(() => expect(pids.map(alive)).toEqual([false, false]), {
        timeout: 1000,
      });
    } finally {
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
  },
);

it.skipIf(!existsSync("/bin/zsh"))(
  "bounds a stalled startup and keeps inherited values",
  async () => {
    const home = fixture();
    writeFileSync(join(home, ".zshrc"), "while true; do :; done\n");
    const warn = vi.fn();
    const env = { PATH: "/usr/bin:/bin", HOME: home, ZDOTDIR: home };
    const get = createShellEnvironment({
      shell: "/bin/zsh",
      home,
      env,
      timeout: 200,
      onFailure: warn,
    });
    expect(await get()).toEqual(env);
    expect(warn).toHaveBeenCalledOnce();
  },
);
