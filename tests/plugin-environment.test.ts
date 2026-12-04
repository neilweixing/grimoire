import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
const agent = fileURLToPath(
  new URL("../apps/grimoire-agent/", import.meta.url),
);
const requireAgent = createRequire(join(agent, "package.json"));
const bootstrap = new URL(
  "../apps/grimoire-agent/src/plugin-environment.ts",
  import.meta.url,
).href;
let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-builtin-environment-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));
function run(overrides: NodeJS.ProcessEnv) {
  const env = { ...process.env };
  delete env.GRIMOIRE_DESKTOP_DATA;
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        requireAgent.resolve("tsx"),
        "--input-type=module",
        "-e",
        `
await import(${JSON.stringify(bootstrap)});
const { getAgentDir } = await import("@earendil-works/pi-coding-agent");
const { homedir, tmpdir } = await import("node:os");
console.log(JSON.stringify({ root: getAgentDir(), memory: process.env.PI_MEMORY_DIR, cache: process.env.PI_WEB_ACCESS_CACHE_ROOT, xdgConfig: process.env.XDG_CONFIG_HOME, xdgCache: process.env.XDG_CACHE_HOME, qmdConfig: process.env.QMD_CONFIG_DIR, qmdIndex: process.env.INDEX_PATH, home: homedir(), temp: tmpdir() }));
`,
      ],
      {
        cwd: agent,
        env: { ...env, HOME: directory, USERPROFILE: directory, ...overrides },
        encoding: "utf8",
        timeout: 15000,
      },
    ),
  );
}
it.each([false, true])(
  "confines SDK, memory, web cache, optional index configuration and temporary files to the profile (desktop: %s)",
  (desktop) => {
    const profile = join(directory, desktop ? "custom-profile" : ".grimoire");
    expect(
      run({
        XDG_CONFIG_HOME: join(directory, "external-config"),
        ...(desktop ? { GRIMOIRE_DESKTOP_DATA: profile } : {}),
      }),
    ).toEqual({
      root: join(profile, "agent"),
      memory: join(profile, "agent", "memory"),
      cache: join(profile, "agent", "pi-web-access", "cache"),
      xdgConfig: join(directory, "external-config"),
      xdgCache: join(profile, "cache"),
      qmdConfig: join(profile, "config", "qmd"),
      qmdIndex: join(profile, "cache", "qmd", "index.sqlite"),
      home: directory,
      temp: join(profile, "tmp"),
    });
    expect(existsSync(join(directory, ".pi"))).toBe(false);
  },
);
it("overrides standalone plugin path variables while retaining old data and the real HOME", () => {
  const legacy = join(directory, ".pi", "agent", "memory");
  mkdirSync(legacy, { recursive: true });
  const file = join(legacy, "MEMORY.md");
  writeFileSync(file, "Existing standalone Pi memory");
  const result = run({
    PI_CODING_AGENT_DIR: join(directory, ".pi", "agent"),
    PI_MEMORY_DIR: legacy,
    PI_WEB_ACCESS_CACHE_ROOT: join(directory, "external-cache"),
    XDG_CONFIG_HOME: join(directory, "old-config"),
    QMD_CONFIG_DIR: join(directory, "old-qmd"),
    INDEX_PATH: join(directory, "old-index.sqlite"),
  });
  expect(result.root).toBe(join(directory, ".grimoire", "agent"));
  expect(result.memory).toBe(join(result.root, "memory"));
  expect(result.home).toBe(directory);
  expect(result.xdgConfig).toBe(join(directory, "old-config"));
  expect(result.qmdConfig).toBe(join(directory, ".grimoire", "config", "qmd"));
  expect(readFileSync(file, "utf8")).toBe("Existing standalone Pi memory");
  expect(existsSync(join(directory, "external-cache"))).toBe(false);
});
