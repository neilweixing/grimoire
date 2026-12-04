import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { z } from "zod";
import type { BuiltinPlugin, BuiltinPluginId } from "@grimoire/core";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";
import { valid, gt } from "semver";
import { PolicyError } from "../execution/policy-error.js";
import { installPluginPackages } from "./plugin-installation.js";
const packages = {
  memory: { name: "pi-memory", version: "0.4.2" },
  "web-access": { name: "pi-web-access", version: "0.48.0" },
} as const;
const preferencesSchema = z
  .object({
    memory: z.boolean(),
    "web-access": z.boolean(),
  })
  .strict();

/** Only the two application-pinned packages can be installed or loaded. */
export class BuiltinPlugins {
  private readonly path: string;
  private preferences: z.infer<typeof preferencesSchema>;
  private webConfigIssue?: { path: string; message: string };
  constructor(
    private readonly agentDir: string,
    private readonly nativeSettings: SettingsManager,
  ) {
    this.path = join(agentDir, "grimoire-plugins.json");
    if (existsSync(this.path)) {
      this.preferences = preferencesSchema.parse(
        JSON.parse(readFileSync(this.path, "utf8")),
      );
    } else {
      // Preserve the two legacy switches without loading or updating their packages.
      const legacy = nativeSettings.getPackages();
      this.preferences = { memory: false, "web-access": false };
      for (const [id, { name }] of Object.entries(packages)) {
        const entry = legacy.find((pkg) => {
          const source = typeof pkg === "string" ? pkg : pkg.source;
          return source === `npm:${name}` || source.startsWith(`npm:${name}@`);
        });
        this.preferences[id as BuiltinPluginId] = Boolean(
          entry &&
          (typeof entry === "string" || entry.extensions?.length !== 0),
        );
      }
    }
  }
  private packagePath(id: BuiltinPluginId, root = this.agentDir) {
    return join(root, "npm", "node_modules", packages[id].name);
  }
  private installed(id: BuiltinPluginId, root = this.agentDir) {
    const path = this.packagePath(id, root);
    if (!existsSync(path))
      return { installedVersion: null, status: "not-installed" as const };
    try {
      const manifest = JSON.parse(
        readFileSync(join(path, "package.json"), "utf8"),
      );
      if (manifest.name !== packages[id].name || !valid(manifest.version))
        throw new Error("Invalid package manifest");
      const entries = manifest.pi?.extensions;
      if (
        !Array.isArray(entries) ||
        !entries.length ||
        entries.some(
          (entry) =>
            typeof entry !== "string" || !existsSync(resolve(path, entry)),
        )
      )
        throw new Error("Missing extension entry point");
      const version: string = manifest.version;
      return {
        installedVersion: version,
        status:
          version === packages[id].version
            ? ("ready" as const)
            : gt(version, packages[id].version)
              ? ("restore-required" as const)
              : ("update-required" as const),
      };
    } catch {
      return { installedVersion: null, status: "broken" as const };
    }
  }
  snapshot(): BuiltinPlugin[] {
    return (Object.keys(packages) as BuiltinPluginId[]).map((id) => ({
      id,
      version: packages[id].version,
      enabled: this.preferences[id],
      ...this.installed(id),
    }));
  }
  isMemoryTool(sourcePath: string) {
    if (this.installed("memory").status !== "ready") return false;
    try {
      // Trust the SDK's loaded source, never a tool name or annotation.
      return realpathSync(sourcePath).startsWith(
        realpathSync(this.packagePath("memory")) + sep,
      );
    } catch {
      return false;
    }
  }
  private save(next: typeof this.preferences) {
    const temp = `${this.path}.tmp`;
    writeFileSync(temp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    renameSync(temp, this.path);
    this.preferences = next;
  }
  async install(id: BuiltinPluginId) {
    if (this.installed(id).status === "ready") return;
    const previouslyInstalled = this.installed(id).status !== "not-installed";
    const enabledAfter = previouslyInstalled ? this.preferences[id] : true;
    const preferencesBefore = { ...this.preferences };
    await this.nativeSettings.reload();
    const tempRoot = join(this.agentDir, "tmp");
    mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
    const staging = mkdtempSync(join(tempRoot, "plugin-install-"));
    let previous = join(staging, "previous");
    const active = join(this.agentDir, "npm");
    let replaced = false;
    let backedUp = false;
    try {
      const targets = (Object.keys(packages) as BuiltinPluginId[]).flatMap(
        (key) => {
          const version =
            key === id
              ? packages[key].version
              : this.installed(key).installedVersion;
          return version
            ? [
                {
                  id: key,
                  version,
                  source: `npm:${packages[key].name}@${version}`,
                },
              ]
            : [];
        },
      );
      await installPluginPackages(
        staging,
        targets.map((target) => target.source),
        this.nativeSettings.getNpmCommand(),
      );
      for (const target of targets) {
        if (
          this.installed(target.id, staging).installedVersion !== target.version
        )
          throw new Error(
            "Installed package version does not match the requested version",
          );
      }
      if (existsSync(active)) {
        renameSync(active, previous);
        backedUp = true;
      }
      renameSync(join(staging, "npm"), active);
      replaced = true;
      // Keep previous package files, including unsupported legacy packages, for recovery.
      if (backedUp) {
        const backups = join(this.agentDir, "npm-backups");
        mkdirSync(backups, { recursive: true, mode: 0o700 });
        const destination = join(
          backups,
          staging.slice(staging.lastIndexOf("plugin-install-")),
        );
        renameSync(previous, destination);
        previous = destination;
      }
      this.save({ ...this.preferences, [id]: enabledAfter });
    } catch {
      this.preferences = preferencesBefore;
      if (replaced) rmSync(active, { recursive: true, force: true });
      if (backedUp) renameSync(previous, active);
      throw new PolicyError(
        "Unable to install the required plugin version. Check your network and retry.",
      );
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  set(id: BuiltinPluginId, enabled: boolean) {
    const installed = this.installed(id);
    if (installed.status === "not-installed" || installed.status === "broken")
      throw new PolicyError("Install the required plugin version first.");
    if (enabled && installed.status !== "ready")
      throw new PolicyError(
        "Install the Grimoire-compatible plugin version before enabling it.",
      );
    this.save({ ...this.preferences, [id]: enabled });
  }
  diagnostics() {
    return this.webConfigIssue && this.preferences["web-access"]
      ? [{ ...this.webConfigIssue }]
      : [];
  }
  paths() {
    this.webConfigIssue = undefined;
    const enabled = (Object.keys(packages) as BuiltinPluginId[]).filter(
      (id) => this.preferences[id] && this.installed(id).status === "ready",
    );
    if (!enabled.length) return [];
    // The entry point configures process-wide paths before SDK or package imports.
    // Never silently fall back to a standalone Pi installation in embedded hosts.
    if (
      !process.env.PI_CODING_AGENT_DIR ||
      resolve(process.env.PI_CODING_AGENT_DIR) !== resolve(this.agentDir) ||
      process.env.PI_MEMORY_DIR !== join(this.agentDir, "memory") ||
      process.env.PI_WEB_ACCESS_CACHE_ROOT !==
        join(this.agentDir, "pi-web-access", "cache")
    ) {
      throw new Error(
        "Built-in plugin storage must be initialized by the Grimoire Agent entry point.",
      );
    }
    if (enabled.includes("web-access")) {
      const path = join(this.agentDir, "web-search.json");
      try {
        const config = existsSync(path)
          ? z
              .record(z.string(), z.unknown())
              .parse(JSON.parse(readFileSync(path, "utf8")))
          : {};
        const githubClone =
          z
            .record(z.string(), z.unknown())
            .nullish()
            .parse(config.githubClone) ?? {};
        const clonePath = join(this.agentDir, "pi-web-access", "github-repos");
        if (githubClone.clonePath !== clonePath) {
          const temp = `${path}.tmp`;
          writeFileSync(
            temp,
            JSON.stringify(
              { ...config, githubClone: { ...githubClone, clonePath } },
              null,
              2,
            ) + "\n",
            { mode: 0o600 },
          );
          renameSync(temp, path);
        }
      } catch {
        // Preserve invalid files and keep unrelated extensions and chats usable.
        // Parser errors can quote credentials, so diagnostics never include them.
        this.webConfigIssue = {
          path,
          message:
            "Web access configuration could not be read or prepared. Fix web-search.json and reload integrations.",
        };
        return enabled
          .filter((id) => id !== "web-access")
          .map((id) => this.packagePath(id));
      }
    }
    return enabled.map((id) => this.packagePath(id));
  }
}
