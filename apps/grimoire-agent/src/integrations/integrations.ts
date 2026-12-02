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
import {
  DefaultPackageManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type {
  IntegrationConfig,
  PluginCatalog,
  PluginUpdate,
} from "@grimoire/core";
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
export const packageSourceSchema = z
  .string()
  .regex(
    /^npm:(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9._^~+-]+)?$/,
  );
import { SkillCatalog } from "./skill-catalog.js";

export class IntegrationStore {
  readonly skills: SkillCatalog;
  readonly nativeSettings: SettingsManager;
  readonly packages: DefaultPackageManager;
  private updateCache?: { checked: number; results: PluginUpdate[] };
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
    this.packages = new DefaultPackageManager({
      cwd: workspace,
      agentDir,
      settingsManager: this.nativeSettings,
      commandOutput: "capture",
    });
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
  async listPackages() {
    await this.nativeSettings.reload();
    return this.nativeSettings.getPackages().map((p) => ({
      source: typeof p === "string" ? p : p.source,
      enabled:
        typeof p === "string" ||
        p.extensions?.length !== 0 ||
        p.skills?.length !== 0,
    }));
  }
  async checkPackageUpdates(
    refresh = false,
    signal?: AbortSignal,
  ): Promise<PluginUpdate[]> {
    signal?.throwIfAborted();
    if (
      !refresh &&
      this.updateCache &&
      Date.now() - this.updateCache.checked < 5 * 60_000
    )
      return this.updateCache.results;
    const configured = new Set(
      (await this.listPackages()).map((pkg) => pkg.source),
    );
    const updates = await this.packages.checkForAvailableUpdates();
    signal?.throwIfAborted();
    const results = updates.filter((update) => configured.has(update.source));
    this.updateCache = { checked: Date.now(), results };
    return results;
  }
  async packageAction(
    action: "install" | "remove" | "enable" | "disable" | "update",
    source: string,
  ) {
    if (action !== "update") source = packageSourceSchema.parse(source);
    await this.nativeSettings.reload();
    if (action === "update") {
      if (
        !this.nativeSettings
          .getPackages()
          .some((p) => (typeof p === "string" ? p : p.source) === source)
      )
        throw new PolicyError("Package not found.");
      await this.packages.update(source);
    } else if (action === "install")
      await this.packages.installAndPersist(source);
    else if (action === "remove") await this.packages.removeAndPersist(source);
    else {
      const current = this.nativeSettings.getPackages();
      if (
        !current.some((p) => (typeof p === "string" ? p : p.source) === source)
      )
        throw new PolicyError("Package not found.");
      this.nativeSettings.setPackages(
        current.map((p) =>
          (typeof p === "string" ? p : p.source) !== source
            ? p
            : action === "enable"
              ? source
              : { source, extensions: [], skills: [], prompts: [], themes: [] },
        ),
      );
    }
    await this.nativeSettings.flush();
    this.updateCache = undefined;
  }
}

export async function searchPlugins(
  query: string,
  offset = 0,
): Promise<PluginCatalog> {
  const url = new URL("https://registry.npmjs.org/-/v1/search");
  url.search = new URLSearchParams({
    text: `keywords:pi-package ${query}`,
    size: "24",
    from: String(offset),
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("The Pi package catalog is unavailable.");
  const body = (await response.json()) as {
    total: number;
    objects: {
      package: { name: string; description?: string; version: string };
    }[];
  };
  return {
    total: body.total,
    packages: body.objects.map(({ package: p }) => ({
      name: p.name,
      description: p.description || "",
      version: p.version,
      url: `https://www.npmjs.com/package/${encodeURIComponent(p.name)}`,
    })),
  };
}
