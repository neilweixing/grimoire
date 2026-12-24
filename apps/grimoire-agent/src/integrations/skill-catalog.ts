import { existsSync, realpathSync, statSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve, relative, isAbsolute, sep } from "node:path";
import {
  loadSkills,
  type Skill,
  type ResourceDiagnostic,
} from "@earendil-works/pi-coding-agent";
import { PolicyError } from "../execution/policy-error.js";
import type { IntegrationStore } from "./integrations.js";

const within = (root: string, path: string) => {
  const local = relative(root, path);
  return local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local);
};

/** Project-owned discovery and resource access over shared integration settings. */
export class SkillCatalog {
  private skills: Skill[] = [];
  private readonly skillRoots = new Map<string, string>();
  private diagnostics: ResourceDiagnostic[] = [];
  constructor(
    private readonly integrations: IntegrationStore,
    readonly workspace: string,
    private readonly additionalPaths: () => string[] = () => [],
  ) {}
  private projectRoots(): string[] {
    const seen = new Set<string>([this.workspace]);
    const roots = [this.workspace];
    for (const candidate of this.additionalPaths()) {
      try {
        const canonical = realpathSync(candidate);
        if (seen.has(canonical) || !statSync(canonical).isDirectory()) continue;
        seen.add(canonical);
        roots.push(canonical);
      } catch {
        // Ignore unavailable additional folders while scanning project skills.
      }
    }
    return roots;
  }
  private get preferences() {
    return this.integrations.skillPreferences();
  }
  private get globalSkillPaths() {
    // Prefer the standard directory while retaining legacy .agents layouts.
    return [
      join(this.integrations.globalSkillRoot, "skills"),
      this.integrations.globalSkillRoot,
    ].filter(existsSync);
  }
  selectSkills(base: { skills: Skill[]; diagnostics: ResourceDiagnostic[] }) {
    const workspace = this.workspace;
    const roots = this.projectRoots();
    const paths = [
      join(this.integrations.agentDir, "skills"),
      ...roots.flatMap((root) => [
        join(root, ".pi", "skills"),
        join(root, ".agents", "skills"),
      ]),
      ...this.preferences.skillPaths.map((p) => this.integrations.resolve(p)),
      ...this.globalSkillPaths,
      this.integrations.systemSkillRoot,
    ].filter(existsSync);
    const extra = loadSkills({
      cwd: workspace,
      agentDir: this.integrations.agentDir,
      skillPaths: paths,
      includeDefaults: false,
    });
    const byName = new Map<string, Skill>();
    const nativeSkills = base.skills.filter(
      (s) =>
        roots.some((root) => within(root, s.filePath)) ||
        within(this.integrations.agentDir, s.filePath),
    );
    for (const skill of [...extra.skills, ...nativeSkills])
      if (!byName.has(skill.name)) byName.set(skill.name, skill);
    this.skills = [...byName.values()];
    this.skillRoots.clear();
    for (const skill of this.skills) {
      try {
        this.skillRoots.set(skill.name, realpathSync(skill.baseDir));
      } catch {}
    }
    this.diagnostics = [...base.diagnostics, ...extra.diagnostics];
    return {
      skills: this.skills.filter(
        (s) => !this.preferences.disabledSkills.includes(s.name),
      ),
      diagnostics: this.diagnostics,
    };
  }
  globalSkillSnapshot() {
    return this.globalSettingsSnapshot().skills;
  }
  globalSettingsSnapshot() {
    const root = join(this.integrations.globalSkillRoot, "skills");
    const { skills, diagnostics } = loadSkills({
      cwd: this.workspace,
      agentDir: this.integrations.agentDir,
      skillPaths: existsSync(root) ? [root] : [],
      includeDefaults: false,
    });
    return {
      skills: this.skillSnapshot(
        skills.filter((skill) => within(root, skill.filePath)),
      ),
      diagnostics: diagnostics
        .filter((issue) => !issue.path || within(root, issue.path))
        .map(({ path, message }) => ({ path, message })),
    };
  }
  skillSnapshot(skills = this.skills) {
    return skills.map((s) => ({
      name: s.name,
      description: s.description,
      filePath: s.filePath,
      enabled: !this.preferences.disabledSkills.includes(s.name),
      modelInvocable: !s.disableModelInvocation,
    }));
  }
  async scan() {
    const selected = this.selectSkills({ skills: [], diagnostics: [] });
    return { ...selected, snapshot: this.skillSnapshot() };
  }
  issues() {
    return this.diagnostics.map(({ path, message }) => ({ path, message }));
  }
  readRoots() {
    return this.skills
      .filter((s) => !this.preferences.disabledSkills.includes(s.name))
      .flatMap((s) => {
        try {
          const pinned = this.skillRoots.get(s.name);
          return pinned && realpathSync(s.baseDir) === pinned ? [pinned] : [];
        } catch {
          return [];
        }
      });
  }
  async skillPath(path: string) {
    const requested = this.integrations.resolve(path);
    for (const skill of this.skills) {
      if (this.preferences.disabledSkills.includes(skill.name)) continue;
      const root = this.skillRoots.get(skill.name);
      if (!root) continue;
      const logical = resolve(skill.baseDir);
      const absolute = within(logical, requested)
        ? join(root, relative(logical, requested))
        : requested;
      if (!within(root, absolute)) continue;
      if (realpathSync(logical) !== root)
        throw new PolicyError("The skill folder changed.");
      let current = root;
      for (const part of relative(root, absolute).split(sep).filter(Boolean)) {
        if (
          [
            ".git",
            ".env",
            ".ssh",
            ".aws",
            ".data",
            ".npmrc",
            "credentials.json",
          ].includes(part) ||
          part.startsWith(".env.") ||
          /\.(pem|key)$/i.test(part)
        )
          throw new PolicyError("This skill resource is protected.");
        current = join(current, part);
        const info = await lstat(current);
        if (
          info.isSymbolicLink() ||
          (info.isFile() && info.nlink > 1) ||
          (!info.isDirectory() && !info.isFile())
        )
          throw new PolicyError(
            "Linked or special skill resources are not allowed.",
          );
      }
      if (realpathSync(root) !== root)
        throw new PolicyError("The skill folder changed.");
      return absolute;
    }
    return undefined;
  }
  async readSkill(path: string) {
    const safe = await this.skillPath(path);
    if (!safe) return undefined;
    if ((await lstat(safe)).size > 8 * 1024 * 1024)
      throw new PolicyError("Skill resource exceeds the read limit.");
    return readFile(safe);
  }
}
