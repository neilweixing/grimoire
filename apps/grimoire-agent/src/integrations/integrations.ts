import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import type { IntegrationConfig } from "@grimoire/core";
import { BuiltinPlugins } from "./builtin-plugins.js";
import { PolicyError } from "../execution/policy-error.js";
import {
  defaultSystemSkillRoot,
  installBuiltinSkills,
} from "../builtin-skills.js";

const exposure = z.enum([
  "direct",
  "deferred",
  "codemode",
  "hidden",
  "codemode-deferred",
]);
const serverSchema = z
  .object({
    command: z.string().min(1).max(4096).optional(),
    args: z.array(z.string().max(8192)).max(200).optional(),
    env: z.record(z.string(), z.string().max(8192)).optional(),
    cwd: z.string().max(4096).optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
    headers: z.record(z.string(), z.string().max(8192)).optional(),
    enabled: z.boolean().optional(),
    exposure: exposure.optional(),
    toolExposure: z.record(z.string(), exposure).optional(),
    timeout: z.number().positive().max(600).optional(),
  })
  .passthrough()
  .refine(
    (v) => Boolean(v.command) !== Boolean(v.url),
    "Each MCP server needs either command or url.",
  );
export const integrationConfigSchema = z
  .object({
    mcp: z
      .object({
        mcpServers: z.record(
          z.string().regex(/^[a-zA-Z0-9_-]+$/),
          serverSchema,
        ),
        autoEnableCodemode: z.boolean().optional(),
      })
      .strict(),
    skillPaths: z.array(z.string().trim().min(1).max(4096)).max(50),
    disabledSkills: z.array(z.string().min(1).max(64)).max(1000),
  })
  .strict()
  .superRefine((v, ctx) => {
    const names = Object.keys(v.mcp.mcpServers).map((n) =>
      n.replace(/-/g, "_"),
    );
    if (new Set(names).size !== names.length)
      ctx.addIssue({
        code: "custom",
        message: "MCP server names must have distinct namespaces.",
      });
  });
import { SkillCatalog } from "./skill-catalog.js";

export class IntegrationStore {
  readonly skills: SkillCatalog;
  readonly nativeSettings: SettingsManager;
  readonly plugins: BuiltinPlugins;
  private readonly preferencesPath: string;
  private readonly mcpPath: string;
  private preferences: {
    skillPaths: string[];
    disabledSkills: string[];
  };
  constructor(
    readonly workspace: string,
    readonly agentDir: string,
    readonly globalSkillRoot = join(homedir(), ".agents"),
    readonly systemSkillRoot = defaultSystemSkillRoot,
  ) {
    installBuiltinSkills(systemSkillRoot, globalSkillRoot);
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    this.preferencesPath = join(agentDir, "grimoire-integrations.json");
    this.mcpPath = join(agentDir, "mcp.json");
    const stored = this.read(this.preferencesPath, {
      skillPaths: [],
      disabledSkills: [],
    });
    this.preferences = {
      skillPaths: stored.skillPaths,
      disabledSkills: stored.disabledSkills,
    };
    this.nativeSettings = SettingsManager.create(workspace, agentDir, {
      projectTrusted: false,
    });
    this.plugins = new BuiltinPlugins(agentDir, this.nativeSettings);
    this.skills = new SkillCatalog(this, workspace);
  }
  private read<T>(path: string, fallback: T): T {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return fallback;
    }
  }
  private write(path: string, value: unknown) {
    const temp = `${path}.tmp`;
    writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(temp, path);
  }
  skillPreferences() {
    return structuredClone(this.preferences);
  }
  config(): IntegrationConfig {
    return structuredClone({
      mcp: this.read(this.mcpPath, { mcpServers: {} }),
      ...this.preferences,
    });
  }
  save(input: unknown) {
    const config = integrationConfigSchema.parse(input);
    for (const path of config.skillPaths) {
      const full = this.resolve(path);
      if (
        !existsSync(full) ||
        (!statSync(full).isDirectory() && !statSync(full).isFile())
      )
        throw new PolicyError("A configured skill path is unavailable.");
    }
    this.write(this.mcpPath, config.mcp);
    this.preferences = {
      skillPaths: config.skillPaths,
      disabledSkills: config.disabledSkills,
    };
    this.write(this.preferencesPath, this.preferences);
  }
  resolve(path: string) {
    return resolve(
      this.workspace,
      path.startsWith("~/") ? join(homedir(), path.slice(2)) : path,
    );
  }
}
