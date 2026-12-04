import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IntegrationStore } from "../apps/grimoire-agent/src/integrations/integrations";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { createApp } from "../apps/grimoire-agent/src/app";

let root: string;
const requireAgent = createRequire(
  new URL("../apps/grimoire-agent/package.json", import.meta.url),
);
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "grimoire-builtins-"));
  mkdirSync(join(root, "agent"));
  writeFileSync(
    join(root, "agent", "settings.json"),
    JSON.stringify({
      npmCommand: [process.execPath, resolve("tests/fixtures/builtin-npm.cjs")],
    }),
  );
  vi.stubEnv("GRIMOIRE_PLUGIN_INSTALL_LOG", join(root, "installs.jsonl"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});
const store = () =>
  new IntegrationStore(
    root,
    join(root, "agent"),
    join(root, "home-agents"),
    join(root, "skills"),
  );
function writePackage(id: "memory" | "web-access", version: string) {
  const name = id === "memory" ? "pi-memory" : "pi-web-access";
  const path = join(root, "agent", "npm", "node_modules", name);
  mkdirSync(path, { recursive: true });
  writeFileSync(
    join(path, "package.json"),
    JSON.stringify({ name, version, pi: { extensions: ["extension.js"] } }),
  );
  writeFileSync(join(path, "extension.js"), "export default () => {};\n");
}
const states = (value = store()) => value.plugins.snapshot();
it("starts uninstalled, installs only pinned versions and persists switches without a registry lookup", async () => {
  const first = store();
  expect(states(first)).toEqual([
    {
      id: "memory",
      version: "0.4.2",
      installedVersion: null,
      status: "not-installed",
      enabled: false,
    },
    {
      id: "web-access",
      version: "0.48.0",
      installedVersion: null,
      status: "not-installed",
      enabled: false,
    },
  ]);
  expect(first.plugins.paths()).toEqual([]);
  expect(() => first.plugins.set("memory", true)).toThrow(
    "Install the required",
  );
  expect(existsSync(join(root, "installs.jsonl"))).toBe(false);
  await first.plugins.install("memory");
  expect(states()[0]).toMatchObject({
    status: "ready",
    installedVersion: "0.4.2",
    enabled: true,
  });
  first.plugins.set("memory", false);
  await first.plugins.install("web-access");
  expect(states().map((plugin) => plugin.enabled)).toEqual([false, true]);
  expect(states().every((plugin) => plugin.status === "ready")).toBe(true);
  const commands = readFileSync(join(root, "installs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(commands.map((args) => args[1])).toEqual([
    "pi-memory@0.4.2",
    "pi-memory@0.4.2",
    "pi-web-access@0.48.0",
  ]);
  expect(
    commands.every(
      (args) => args[0] === "install" && args.includes("--legacy-peer-deps"),
    ),
  ).toBe(true);
  await first.plugins.install("memory");
  expect(states()[0]!.enabled).toBe(false);
});
it.each(["0.3.0", "1.0.0"])(
  "reports an installed version %s and preserves a disabled switch when syncing it",
  async (version) => {
    writePackage("memory", version);
    const first = store();
    expect(states(first)[0]!.status).toBe(
      version === "0.3.0" ? "update-required" : "restore-required",
    );
    expect(() => first.plugins.set("memory", true)).toThrow(
      "Grimoire-compatible",
    );
    first.plugins.set("memory", false);
    const memory = join(root, "agent", "memory");
    mkdirSync(memory);
    writeFileSync(join(memory, "MEMORY.md"), "Retained memory");
    await first.plugins.install("memory");
    expect(states()[0]).toMatchObject({
      installedVersion: "0.4.2",
      status: "ready",
      enabled: false,
    });
    expect(readFileSync(join(memory, "MEMORY.md"), "utf8")).toBe(
      "Retained memory",
    );
  },
);
it.each(["GRIMOIRE_PLUGIN_INSTALL_FAILURE", "GRIMOIRE_PLUGIN_WRONG_VERSION"])(
  "keeps the existing tree and switches after %s, and permits retry",
  async (failure) => {
    writePackage("memory", "0.3.0");
    writePackage("web-access", "0.48.0");
    const first = store();
    first.plugins.set("web-access", true);
    const original = readFileSync(
      join(root, "agent", "grimoire-plugins.json"),
      "utf8",
    );
    const marker = join(root, "agent", "npm", "legacy-retained.txt");
    writeFileSync(marker, "Existing package data");
    vi.stubEnv(failure, "1");
    await expect(first.plugins.install("memory")).rejects.toThrow(
      "Unable to install",
    );
    expect(states(first)[0]!.installedVersion).toBe("0.3.0");
    expect(readFileSync(marker, "utf8")).toBe("Existing package data");
    expect(
      readFileSync(join(root, "agent", "grimoire-plugins.json"), "utf8"),
    ).toBe(original);
    vi.stubEnv(failure, "0");
    await first.plugins.install("memory");
    expect(states()[0]!.status).toBe("ready");
    expect(states()[1]).toMatchObject({
      enabled: true,
      installedVersion: "0.48.0",
    });
  },
);
it("rolls back the package swap if saving preferences fails", async () => {
  writePackage("memory", "0.3.0");
  const first = store();
  mkdirSync(join(root, "agent", "grimoire-plugins.json.tmp"));
  await expect(first.plugins.install("memory")).rejects.toThrow(
    "Unable to install",
  );
  expect(states(first)[0]!.installedVersion).toBe("0.3.0");
});
it("recognizes broken packages and only loads matching installed versions", () => {
  writePackage("memory", "0.4.2");
  writePackage("web-access", "0.48.0");
  const first = store();
  vi.stubEnv("PI_CODING_AGENT_DIR", first.agentDir);
  vi.stubEnv("PI_MEMORY_DIR", join(first.agentDir, "memory"));
  vi.stubEnv(
    "PI_WEB_ACCESS_CACHE_ROOT",
    join(first.agentDir, "pi-web-access", "cache"),
  );
  first.plugins.set("memory", true);
  first.plugins.set("web-access", true);
  writeFileSync(
    join(first.agentDir, "web-search.json"),
    JSON.stringify({ githubClone: null, fixtureOption: "retained" }),
  );
  expect(first.plugins.paths()).toHaveLength(2);
  expect(
    JSON.parse(readFileSync(join(first.agentDir, "web-search.json"), "utf8")),
  ).toEqual({
    githubClone: {
      clonePath: join(first.agentDir, "pi-web-access", "github-repos"),
    },
    fixtureOption: "retained",
  });
  writePackage("memory", "0.3.0");
  expect(first.plugins.paths()).toHaveLength(1);
  rmSync(
    join(
      first.agentDir,
      "npm",
      "node_modules",
      "pi-web-access",
      "extension.js",
    ),
  );
  expect(states(first)[1]!.status).toBe("broken");
  expect(first.plugins.paths()).toEqual([]);
});
it("trusts only tools sourced from the matching installed Memory package", () => {
  writePackage("memory", "0.4.2");
  writePackage("web-access", "0.48.0");
  const first = store();
  const packages = join(first.agentDir, "npm", "node_modules");
  const memory = join(packages, "pi-memory");
  expect(first.plugins.isMemoryTool(join(memory, "extension.js"))).toBe(true);
  expect(first.plugins.isMemoryTool("<inline:memory_read>")).toBe(false);
  expect(
    first.plugins.isMemoryTool(join(packages, "pi-web-access", "extension.js")),
  ).toBe(false);
  const other = join(packages, "pi-memory-other");
  mkdirSync(other);
  writeFileSync(join(other, "extension.js"), "export default () => {};\n");
  expect(first.plugins.isMemoryTool(join(other, "extension.js"))).toBe(false);
  symlinkSync(other, join(memory, "linked"), "junction");
  expect(
    first.plugins.isMemoryTool(join(memory, "linked", "extension.js")),
  ).toBe(false);
  writePackage("memory", "0.3.0");
  expect(first.plugins.isMemoryTool(join(memory, "extension.js"))).toBe(false);
});
it("preserves legacy switches and leaves old declarations untouched", () => {
  const original = JSON.stringify({
    packages: [
      "npm:pi-memory@0.4.2",
      { source: "npm:pi-web-access", extensions: [] },
      "npm:other",
    ],
  });
  writeFileSync(join(root, "agent", "settings.json"), original);
  expect(states().map((plugin) => plugin.enabled)).toEqual([true, false]);
  expect(readFileSync(join(root, "agent", "settings.json"), "utf8")).toBe(
    original,
  );
});
it("accepts only the two application-pinned installs and switches", async () => {
  const app = createApp(new SettingsStore(join(root, "providers.json")), {
    dataDir: join(root, "data"),
    integrationDir: join(root, "agent"),
    globalSkillRoot: join(root, "home-agents"),
    systemSkillRoot: join(root, "skills"),
  });
  const request = (path: string, input: unknown, method = "POST") =>
    app.request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  try {
    for (const endpoint of ["lookup?source=pi-memory", "catalog", "updates"])
      expect((await app.request(`/api/plugins/${endpoint}`)).status).toBe(404);
    expect(
      (
        await request("/api/plugins", {
          action: "install",
          source: "npm:other",
        })
      ).status,
    ).toBe(404);
    for (const input of [
      { id: "other" },
      { id: "memory", version: "9.9.9" },
      { id: "memory", source: "npm:other" },
      { id: "memory", action: "remove" },
    ])
      expect((await request("/api/plugins/install", input)).status).toBe(400);
    expect(
      (await request("/api/plugins", { id: "memory", enabled: true }, "PUT"))
        .status,
    ).toBe(403);
    const installed = await request("/api/plugins/install", { id: "memory" });
    expect(installed.status).toBe(200);
    expect((await installed.json()).plugins[0]).toMatchObject({
      installedVersion: "0.4.2",
      status: "ready",
      enabled: true,
    });
    expect(
      (await request("/api/plugins", { id: "memory", enabled: false }, "PUT"))
        .status,
    ).toBe(200);
    const current = await (await app.request("/api/integrations")).json();
    expect(current.plugins[0].enabled).toBe(false);
    expect(current).not.toHaveProperty("packages");
  } finally {
    await app.dispose();
  }
});
it.each(['{"apiKey":"private-fixture",', "[]", '{"githubClone":42}'])(
  "isolates invalid web configuration while preserving its contents (%s)",
  (config) => {
    writePackage("memory", "0.4.2");
    writePackage("web-access", "0.48.0");
    const first = store();
    vi.stubEnv("PI_CODING_AGENT_DIR", first.agentDir);
    vi.stubEnv("PI_MEMORY_DIR", join(first.agentDir, "memory"));
    vi.stubEnv(
      "PI_WEB_ACCESS_CACHE_ROOT",
      join(first.agentDir, "pi-web-access", "cache"),
    );
    first.plugins.set("memory", true);
    first.plugins.set("web-access", true);
    const path = join(first.agentDir, "web-search.json");
    writeFileSync(path, config);
    expect(first.plugins.paths()).toEqual([
      join(first.agentDir, "npm", "node_modules", "pi-memory"),
    ]);
    expect(first.plugins.diagnostics()).toEqual([
      { path, message: expect.stringContaining("Web access") },
    ]);
    expect(JSON.stringify(first.plugins.diagnostics())).not.toContain(
      "private-fixture",
    );
    expect(readFileSync(path, "utf8")).toBe(config);
    expect(first.plugins.snapshot().map((plugin) => plugin.enabled)).toEqual([
      true,
      true,
    ]);
    writeFileSync(
      path,
      JSON.stringify({ githubClone: null, fixtureOption: "preserved" }),
    );
    expect(first.plugins.paths()).toHaveLength(2);
    expect(first.plugins.diagnostics()).toEqual([]);
    first.plugins.set("web-access", false);
    writeFileSync(path, config);
    expect(first.plugins.paths()).toHaveLength(1);
    expect(first.plugins.diagnostics()).toEqual([]);
  },
);
it.each(["normal", "invalid-config"])(
  "runs real installed packages through native Pi, confines writes and defers live toggles (%s)",
  (mode) => {
    const stdout = execFileSync(
      process.execPath,
      [
        "--import",
        requireAgent.resolve("tsx"),
        resolve("tests/fixtures/builtin-plugins.mjs"),
        root,
        mode,
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, PI_OFFLINE: "1" },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    expect(JSON.parse(stdout.trim().split("\n").at(-1)!).verified).toBe(true);
  },
  65000,
);
