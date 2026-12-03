import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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
  directory = mkdtempSync(join(tmpdir(), "grimoire-plugin-environment-"));
  // Capture the path at module load, as Pi memory plugins do.
  writeFileSync(
    join(directory, "plugin.mjs"),
    `import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const memory = process.env.PI_MEMORY_DIR || join(root, "memory");
mkdirSync(memory, { recursive: true });
writeFileSync(join(memory, "MEMORY.md"), "Fixture memory");
export default { root, memory, home: homedir() };`,
  );
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function run(overrides: NodeJS.ProcessEnv) {
  const env = { ...process.env };
  for (const name of [
    "PI_CODING_AGENT_DIR",
    "PI_MEMORY_DIR",
    "GRIMOIRE_DESKTOP_DATA",
  ])
    delete env[name];
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        requireAgent.resolve("tsx"),
        "--input-type=module",
        "-e",
        `await import(${JSON.stringify(bootstrap)});
const plugin = await import(${JSON.stringify(pathToFileURL(join(directory, "plugin.mjs")).href)});
const { getAgentDir } = await import("@earendil-works/pi-coding-agent");
console.log(JSON.stringify({ ...plugin.default, sdkRoot: getAgentDir() }));`,
      ],
      {
        cwd: agent,
        env: {
          ...env,
          HOME: directory,
          USERPROFILE: directory,
          ...overrides,
        },
        encoding: "utf8",
        timeout: 15_000,
      },
    ),
  );
}

it("redirects SDK and module-load plugin data to the selected desktop profile", () => {
  const profile = join(directory, ".grimoire");
  const root = join(profile, "agent");
  expect(run({ GRIMOIRE_DESKTOP_DATA: profile })).toEqual({
    root,
    sdkRoot: root,
    memory: join(root, "memory"),
    home: directory,
  });
  expect(readFileSync(join(root, "memory", "MEMORY.md"), "utf8")).toBe(
    "Fixture memory",
  );
  expect(existsSync(join(directory, ".pi"))).toBe(false);
});

it("preserves an explicit Pi root and existing data", () => {
  const root = join(directory, "custom-pi");
  const legacy = join(directory, "legacy-memory.md");
  writeFileSync(legacy, "Existing memory");
  const result = run({
    GRIMOIRE_DESKTOP_DATA: join(directory, "desktop-dev"),
    PI_CODING_AGENT_DIR: root,
  });
  expect(result.root).toBe(root);
  expect(result.sdkRoot).toBe(root);
  expect(readFileSync(legacy, "utf8")).toBe("Existing memory");
});

it("preserves a plugin-specific memory directory", () => {
  const memory = join(directory, "custom-memory");
  const result = run({
    GRIMOIRE_DESKTOP_DATA: join(directory, ".grimoire"),
    PI_MEMORY_DIR: memory,
  });
  expect(result.memory).toBe(memory);
  expect(readFileSync(join(memory, "MEMORY.md"), "utf8")).toBe(
    "Fixture memory",
  );
});

it("replaces only the default .pi directory for source web plugins", () => {
  const result = run({});
  expect(result.root).toBe(join(directory, ".grimoire", "agent"));
  expect(result.sdkRoot).toBe(result.root);
  expect(result.memory).toBe(join(directory, ".grimoire", "agent", "memory"));
  expect(existsSync(join(directory, ".pi"))).toBe(false);
});
