import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceRegistry } from "../apps/grimoire-agent/src/workspaces/workspaces";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { IntegrationStore } from "../apps/grimoire-agent/src/integrations/integrations";
import {
  builtinSkillNames,
  defaultSystemSkillRoot,
} from "../apps/grimoire-agent/src/builtin-skills";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-global-skills-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));
const skill = (
  root: string,
  name: string,
  content = "Fixture instructions",
) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "SKILL.md");
  writeFileSync(
    path,
    `---\nname: ${name}\ndescription: Fixture skill\n---\n${content}`,
  );
  return path;
};
const create = (workspace = "workspace") => {
  const root = join(directory, workspace);
  mkdirSync(root, { recursive: true });
  return new IntegrationStore(
    root,
    join(directory, "integrations"),
    join(directory, "home", ".agents"),
    join(directory, "system-skills"),
  );
};

it("keeps project Skill snapshots independent while sharing global configuration", async () => {
  const project = join(directory, "project-a");
  const other = join(directory, "project-b");
  const firstPath = skill(
    join(project, ".agents", "skills"),
    "project-a-skill",
  );
  const secondPath = skill(join(other, ".agents", "skills"), "project-b-skill");
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      workspace: project,
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "global"),
    },
  );
  try {
    const first = registry.service("default");
    const second = registry.service(registry.add(other).id);
    expect(first.integrations).toBe(second.integrations);
    await Promise.all([first.availableSkills(), second.availableSkills()]);
    expect(first.skills).not.toBe(second.skills);
    expect(
      (await first.skills.readSkill(realpathSync(firstPath)))?.toString(),
    ).toContain("Fixture instructions");
    expect(
      await first.skills.readSkill(realpathSync(secondPath)),
    ).toBeUndefined();
    expect(
      (await second.skills.readSkill(realpathSync(secondPath)))?.toString(),
    ).toContain("Fixture instructions");
    expect(
      await second.skills.readSkill(realpathSync(firstPath)),
    ).toBeUndefined();
    for (const [service, name, path] of [
      [first, "project-a-skill", firstPath],
      [second, "project-b-skill", secondPath],
    ] as const) {
      const snapshot = await service.integrationSnapshot();
      expect(snapshot.skills.map((s) => s.name)).toEqual([
        name,
        ...builtinSkillNames,
      ]);
      expect(
        snapshot.skills[0]?.filePath.replace(/^\/var\//, "/private/var/"),
      ).toBe(path.replace(/^\/var\//, "/private/var/"));
    }
    expect(
      (await registry.integrationSnapshot()).skills.map((s) => s.name).sort(),
    ).toEqual([]);
    expect(
      (await first.skills.readSkill(realpathSync(firstPath)))?.toString(),
    ).toContain("Fixture instructions");
    await registry.changeIntegrations(() =>
      first.integrations.save({
        ...first.integrations.config(),
        disabledSkills: ["project-a-skill"],
      }),
    );
    expect((await first.availableSkills()).map((s) => s.name)).toEqual(
      builtinSkillNames,
    );
    expect((await second.availableSkills()).map((s) => s.name)).toEqual(
      ["project-b-skill", ...builtinSkillNames].sort(),
    );
  } finally {
    await registry.dispose();
  }
});

it("lists only user-wide Skills in settings while retaining session Skills", async () => {
  const project = join(directory, "project");
  const globalRoot = join(directory, "home", ".agents");
  const global = skill(
    join(globalRoot, "skills"),
    "shared-fixture",
    "Global content",
  );
  skill(join(globalRoot, "skills", "nested"), "nested-fixture");
  skill(join(globalRoot, "outside-skills"), "outside-fixture");
  const local = skill(
    join(project, ".agents", "skills"),
    "shared-fixture",
    "Project content",
  );
  skill(join(project, ".pi", "skills"), "project-only");
  const custom = skill(join(directory, "custom"), "custom-fixture");
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      workspace: project,
      globalSkillRoot: globalRoot,
      systemSkillRoot: join(directory, "system-skills"),
    },
  );
  try {
    registry.integrations.save({
      ...registry.integrations.config(),
      skillPaths: [custom],
    });
    const first = await registry.integrationSnapshot();
    expect(first.skills.map((s) => s.name).sort()).toEqual([
      "nested-fixture",
      "shared-fixture",
    ]);
    expect(
      first.skills.find((s) => s.name === "shared-fixture")?.filePath,
    ).toBe(global);
    const service = registry.service("default");
    const choices = await service.availableSkills();
    expect(choices.find((s) => s.name === "shared-fixture")?.filePath).toBe(
      realpathSync(local),
    );
    expect(choices.map((s) => s.name)).toEqual(
      expect.arrayContaining([
        "project-only",
        "custom-fixture",
        ...builtinSkillNames,
      ]),
    );
    expect((await registry.integrationSnapshot()).skills).toEqual(first.skills);
    await registry.changeIntegrations(() =>
      registry.integrations.save({
        ...registry.integrations.config(),
        disabledSkills: ["shared-fixture"],
      }),
    );
    expect(
      (await registry.integrationSnapshot()).skills.find(
        (s) => s.name === "shared-fixture",
      )?.enabled,
    ).toBe(false);
    expect((await service.availableSkills()).map((s) => s.name)).not.toContain(
      "shared-fixture",
    );
    expect(readFileSync(global, "utf8")).toContain("Global content");
  } finally {
    await registry.dispose();
  }
});

it("reports only canonical global Skill errors in settings before and after opening projects", async () => {
  const project = join(directory, "project");
  const other = join(directory, "other");
  const globalRoot = join(directory, "home", ".agents");
  const invalidSkill = (root: string, name: string) => {
    const path = skill(root, name);
    writeFileSync(path, `---\nname: ${name}\n---\nMissing description`);
    return path;
  };
  const globalError = invalidSkill(join(globalRoot, "skills"), "broken-global");
  const projectError = invalidSkill(
    join(project, ".agents", "skills"),
    "broken-project",
  );
  invalidSkill(join(other, ".pi", "skills"), "broken-other");
  const customError = invalidSkill(join(directory, "custom"), "broken-custom");
  invalidSkill(join(globalRoot, "legacy"), "broken-legacy");
  invalidSkill(join(globalRoot, "skills-other"), "broken-sibling");
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      workspace: project,
      globalSkillRoot: globalRoot,
      systemSkillRoot: join(directory, "system-skills"),
    },
  );
  const expected = [
    { path: globalError, message: "description is required", source: "skills" },
  ];
  try {
    registry.integrations.save({
      ...registry.integrations.config(),
      skillPaths: [customError],
    });
    expect((await registry.integrationSnapshot()).diagnostics).toEqual(
      expected,
    );
    const first = registry.service("default");
    registry.service(registry.add(other).id);
    // Session diagnostics retain the project error for their owning runtime.
    expect((await first.integrationSnapshot()).diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: realpathSync(projectError),
          source: "skills",
        }),
      ]),
    );
    expect((await registry.integrationSnapshot()).diagnostics).toEqual(
      expected,
    );
    skill(join(globalRoot, "skills"), "broken-global");
    expect((await registry.changeIntegrations(() => {})).diagnostics).toEqual(
      [],
    );
  } finally {
    await registry.dispose();
  }
});

it("uses flat global Markdown Skills in settings, the picker, and native commands", async () => {
  const globalRoot = join(directory, "home", ".agents");
  const skillDir = join(globalRoot, "skills");
  mkdirSync(skillDir, { recursive: true });
  const path = join(skillDir, "flat.md");
  writeFileSync(
    path,
    "---\nname: flat-fixture\ndescription: Flat global Skill\n---\nFlat global instructions",
  );
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      workspace: join(directory, "project"),
      globalSkillRoot: globalRoot,
      systemSkillRoot: join(directory, "system-skills"),
    },
  );
  try {
    const listed = (await registry.integrationSnapshot()).skills;
    expect(listed.find((s) => s.name === "flat-fixture")).toMatchObject({
      filePath: path,
      enabled: true,
    });
    const service = registry.service("default");
    expect(
      (await service.availableSkills()).find((s) => s.name === "flat-fixture"),
    ).toEqual(listed[0]);
    const supervisor = await service.supervisor();
    const thread = await supervisor.createThread();
    await supervisor.sendMessage(thread.metadata.id, {
      content: "/skill:flat-fixture Task",
    });
    const deadline = Date.now() + 5000;
    while (
      (await supervisor.getThread(thread.metadata.id)).metadata.status ===
      "running"
    ) {
      if (Date.now() > deadline)
        throw new Error("Flat Skill fixture did not settle");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const transcript = await supervisor.getThread(thread.metadata.id);
    expect(
      JSON.stringify(transcript.messages.find((m) => m.role === "user")),
    ).toContain("Flat global instructions");
    await registry.changeIntegrations(() =>
      registry.integrations.save({
        ...registry.integrations.config(),
        disabledSkills: ["flat-fixture"],
      }),
    );
    expect((await registry.integrationSnapshot()).skills[0]?.enabled).toBe(
      false,
    );
    expect((await service.availableSkills()).map((s) => s.name)).not.toContain(
      "flat-fixture",
    );
  } finally {
    await registry.dispose();
  }
});

it("uses the global skills directory as the ignore-rule root in both catalogs", async () => {
  const integrations = create();
  const root = integrations.globalSkillRoot;
  const path = skill(join(root, "skills"), "visible-fixture");
  skill(join(root, "skills"), "ignored-fixture");
  writeFileSync(join(root, ".gitignore"), "skills/\n");
  writeFileSync(join(root, "skills", ".gitignore"), "ignored-fixture/\n");
  const listed = integrations.skills.globalSkillSnapshot();
  expect(listed.map((s) => s.name)).toEqual(["visible-fixture"]);
  const session = await integrations.skills.scan();
  expect(
    session.snapshot.find((s) => s.name === "visible-fixture")?.filePath,
  ).toBe(path);
  expect(session.snapshot.map((s) => s.name)).not.toContain("ignored-fixture");
});

it("prefers canonical global Skills over same-named legacy Skills in both catalogs", async () => {
  const integrations = create();
  const root = integrations.globalSkillRoot;
  const canonical = skill(
    join(root, "skills"),
    "shared-fixture",
    "Canonical global instructions",
  );
  skill(join(root, "a-legacy"), "shared-fixture", "Legacy global instructions");
  expect(integrations.skills.globalSkillSnapshot()[0]?.filePath).toBe(
    canonical,
  );
  expect(
    (await integrations.skills.scan()).snapshot.find(
      (s) => s.name === "shared-fixture",
    )?.filePath,
  ).toBe(canonical);
});

describe("global Skills", () => {
  it("defaults to the real user .agents directory without creating it", () => {
    const integrations = new IntegrationStore(
      directory,
      join(directory, "default-integrations"),
      undefined,
      join(directory, "system-skills"),
    );
    expect(integrations.globalSkillRoot).toBe(join(homedir(), ".agents"));
    expect(integrations.config()).not.toHaveProperty("loadGlobalSkills");
  });

  it("loads nested global Skills by default for every workspace", async () => {
    const global = skill(
      join(directory, "home", ".agents", "skills"),
      "global-fixture",
    );
    const first = create("one");
    const second = create("two");
    await first.skills.scan();
    await second.skills.scan();
    expect(first.skills.skillSnapshot().map((item) => item.name)).toContain(
      "global-fixture",
    );
    expect(second.skills.skillSnapshot().map((item) => item.name)).toContain(
      "global-fixture",
    );
    expect((await first.skills.readSkill(global))?.toString()).toContain(
      "Fixture instructions",
    );
  });

  it("persists per-Skill disable choices without changing files or custom Skills", async () => {
    const global = skill(
      join(directory, "home", ".agents", "skills"),
      "global-fixture",
    );
    const custom = skill(join(directory, "external"), "custom-fixture");
    const integrations = create();
    integrations.save({ ...integrations.config(), skillPaths: [custom] });
    await integrations.skills.scan();
    expect(await integrations.skills.readSkill(global)).toBeDefined();
    integrations.save({
      ...integrations.config(),
      disabledSkills: ["global-fixture"],
    });
    await integrations.skills.scan();
    expect(
      integrations.skills
        .skillSnapshot()
        .find((item) => item.name === "global-fixture")?.enabled,
    ).toBe(false);
    expect(
      integrations.skills
        .skillSnapshot()
        .find((item) => item.name === "custom-fixture")?.enabled,
    ).toBe(true);
    expect(await integrations.skills.readSkill(global)).toBeUndefined();
    expect(integrations.skills.readRoots()).not.toContain(
      join(directory, "home", ".agents", "skills", "global-fixture"),
    );
    expect(readFileSync(global, "utf8")).toContain("Fixture instructions");
    const reopened = create();
    await reopened.skills.scan();
    expect(
      reopened.skills
        .skillSnapshot()
        .find((item) => item.name === "global-fixture")?.enabled,
    ).toBe(false);
    expect(await reopened.skills.readSkill(global)).toBeUndefined();
    reopened.save({ ...reopened.config(), disabledSkills: [] });
    await reopened.skills.scan();
    expect(
      reopened.skills
        .skillSnapshot()
        .find((item) => item.name === "global-fixture")?.enabled,
    ).toBe(true);
    expect(await reopened.skills.readSkill(global)).toBeDefined();
  });

  it("prefers a project Skill over a same-named global Skill", async () => {
    const integrations = create();
    skill(
      join(directory, "home", ".agents", "skills"),
      "shared-fixture",
      "Global content",
    );
    const local = skill(
      join(integrations.workspace, ".agents", "skills"),
      "shared-fixture",
      "Project content",
    );
    await integrations.skills.scan();
    expect(
      integrations.skills
        .skillSnapshot()
        .filter((item) => item.name === "shared-fixture"),
    ).toHaveLength(1);
    expect(integrations.skills.skillSnapshot()[0]?.filePath).toBe(local);
  });

  it("loads global Skills with legacy preferences and tolerates a missing folder", async () => {
    const integrations = create();
    expect(existsSync(integrations.globalSkillRoot)).toBe(false);
    expect(integrations.skills.globalSkillSnapshot()).toEqual([]);
    await integrations.skills.scan();
    expect(integrations.skills.skillSnapshot().map((s) => s.name)).toEqual(
      builtinSkillNames,
    );
    writeFileSync(
      join(integrations.agentDir, "grimoire-integrations.json"),
      JSON.stringify({ skillPaths: [], disabledSkills: [] }),
    );
    const reopened = create();
    expect(reopened.config()).not.toHaveProperty("loadGlobalSkills");
    skill(join(directory, "home", ".agents", "skills"), "late-global-fixture");
    await reopened.skills.scan();
    expect(reopened.skills.skillSnapshot().map((item) => item.name)).toContain(
      "late-global-fixture",
    );
  });
});

it("uses the same project Skill in the picker and native Pi commands with shared integrations", async () => {
  const global = join(directory, "global");
  skill(join(global, "skills"), "same-name", "Global instructions");
  const project = join(directory, "project");
  const other = join(directory, "other");
  mkdirSync(project);
  mkdirSync(other);
  const first = skill(
    join(project, ".agents", "skills"),
    "same-name",
    "Project instructions",
  );
  const second = skill(
    join(other, ".agents", "skills"),
    "same-name",
    "Other project instructions",
  );
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "data"),
      workspace: project,
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: global,
    },
  );
  try {
    const registered = registry.add(other, "Other");
    for (const [id, expected, content] of [
      ["default", first, "Project instructions"],
      [registered.id, second, "Other project instructions"],
      ["default", first, "Project instructions"],
    ]) {
      const service = registry.service(id);
      const choices = await service.availableSkills();
      const chosen = choices.find((value) => value.name === "same-name")!;
      expect(chosen.filePath.replace(/^\/var\//, "/private/var/")).toBe(
        expected.replace(/^\/var\//, "/private/var/"),
      );
      const supervisor = await service.supervisor();
      const current = await supervisor.createThread();
      await supervisor.sendMessage(current.metadata.id, {
        content: "/skill:same-name Task",
      });
      const end = Date.now() + 5000;
      while (
        (await supervisor.getThread(current.metadata.id)).metadata.status ===
        "running"
      ) {
        if (Date.now() > end) throw new Error("Skill fixture did not settle");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const snapshot = await supervisor.getThread(current.metadata.id);
      const user = JSON.stringify(
        snapshot.messages.find((message) => message.role === "user"),
      );
      expect(user).toContain(content);
      expect(user).not.toContain("Global instructions");
    }
  } finally {
    await registry.dispose();
  }
});

it.each([true, false])(
  "refreshes opened native sessions after project Skills change (picker opened: %s)",
  async (openPicker) => {
    const global = join(directory, "global");
    skill(join(global, "skills"), "same-name", "Global instructions");
    const project = join(directory, "project");
    mkdirSync(project);
    const registry = new WorkspaceRegistry(
      new SettingsStore(join(directory, "providers.json")),
      {
        dataDir: join(directory, "data"),
        workspace: project,
        systemSkillRoot: join(directory, "system-skills"),
        globalSkillRoot: global,
      },
    );
    try {
      const service = registry.service("default");
      const supervisor = await service.supervisor();
      const first = await supervisor.createThread();
      const second = await supervisor.createThread();
      const reload = vi.spyOn(supervisor, "reloadThread");
      await service.prepareIntegrations(first.metadata.id);
      await service.prepareIntegrations(first.metadata.id);
      expect(reload).not.toHaveBeenCalled();
      const local = skill(
        join(project, ".agents", "skills"),
        "same-name",
        "Late project instructions",
      );
      if (openPicker)
        expect(
          (await service.availableSkills()).find((s) => s.name === "same-name")
            ?.filePath,
        ).toContain("project/.agents/skills/same-name");
      const send = async (id: string, content: string) => {
        await service.prepareIntegrations(id);
        await supervisor.sendMessage(id, { content });
        const deadline = Date.now() + 5000;
        while ((await supervisor.getThread(id)).metadata.status === "running") {
          if (Date.now() > deadline)
            throw new Error("Skill fixture did not settle");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return (await supervisor.getThread(id)).messages
          .filter((m) => m.role === "user")
          .at(-1);
      };
      for (const current of [first, second]) {
        const user = JSON.stringify(
          await send(current.metadata.id, "/skill:same-name Task"),
        );
        expect(user).toContain("Late project instructions");
        expect(user).not.toContain("Global instructions");
      }
      expect(reload).toHaveBeenCalledTimes(2);
      await service.prepareIntegrations(second.metadata.id);
      expect(reload).toHaveBeenCalledTimes(2);
      rmSync(local);
      expect(
        JSON.stringify(
          await send(first.metadata.id, "/skill:same-name Next task"),
        ),
      ).toContain("Global instructions");
      const snapshot = await supervisor.getThread(first.metadata.id);
      expect(snapshot.messages.filter((m) => m.role === "user")).toHaveLength(
        2,
      );
    } finally {
      await registry.dispose();
    }
  },
);

describe("built-in Skills", () => {
  const python = process.platform === "win32" ? "python" : "python3";
  it.skipIf(spawnSync(python, ["--version"]).status !== 0)(
    "keeps helper destinations discoverable when shell HOME is isolated",
    async () => {
      const integrations = create();
      const userSkills = join(integrations.globalSkillRoot, "skills");
      skill(userSkills, "installed-fixture");
      const scripts = join(
        integrations.systemSkillRoot,
        "skill-installer",
        "scripts",
      );
      const isolatedHome = join(directory, "shell-home");
      mkdirSync(isolatedHome);
      const result = JSON.parse(
        execFileSync(
          python,
          [
            "-B",
            "-c",
            `import importlib.util, json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(sys.argv[1]) / filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module
installer = load("installer", "install-skill-from-github.py")
listing = load("listing", "list-skills.py")
print(json.dumps({"destination": installer._default_dest(), "installed": sorted(listing._installed_skills())}))`,
            scripts,
          ],
          {
            env: {
              ...process.env,
              HOME: isolatedHome,
              USERPROFILE: isolatedHome,
            },
            encoding: "utf8",
          },
        ),
      );
      expect(result).toEqual({
        destination: userSkills,
        installed: ["installed-fixture"],
      });
      expect(
        (await integrations.skills.scan()).skills.map((s) => s.name),
      ).toContain("installed-fixture");
    },
  );

  it("uses the Grimoire system directory by default", () => {
    expect(defaultSystemSkillRoot).toBe(
      join(homedir(), ".grimoire", "skills", ".system"),
    );
  });

  it("installs bundled resources, refreshes built-ins, and preserves disable choices", async () => {
    const integrations = create();
    const creator = join(integrations.systemSkillRoot, "skill-creator");
    await integrations.skills.scan();
    expect(
      await integrations.skills.readSkill(join(creator, "SKILL.md")),
    ).toBeDefined();
    expect(
      await integrations.skills.readSkill(
        join(creator, "scripts", "init_skill.py"),
      ),
    ).toBeDefined();
    expect(
      await integrations.skills.readSkill(
        join(creator, "references", "openai_yaml.md"),
      ),
    ).toBeDefined();
    expect(existsSync(join(creator, "license.txt"))).toBe(true);
    expect(integrations.config().skillPaths).toEqual([]);
    const original = readFileSync(join(creator, "SKILL.md"), "utf8");
    writeFileSync(join(creator, "SKILL.md"), "Stale bundled instructions");
    integrations.save({
      ...integrations.config(),
      disabledSkills: ["skill-creator"],
    });
    const reopened = create();
    expect(readFileSync(join(creator, "SKILL.md"), "utf8")).toBe(original);
    const disabled = await reopened.skills.scan();
    expect(disabled.skills.map((s) => s.name)).toEqual(
      builtinSkillNames.filter((name) => name !== "skill-creator"),
    );
    expect(
      disabled.snapshot.find((s) => s.name === "skill-creator")?.enabled,
    ).toBe(false);
    expect(
      await reopened.skills.readSkill(join(creator, "SKILL.md")),
    ).toBeUndefined();
    reopened.save({ ...reopened.config(), disabledSkills: [] });
    expect((await reopened.skills.scan()).skills.map((s) => s.name)).toEqual(
      builtinSkillNames,
    );
  });

  it("lets global and project Skills override a same-named built-in", async () => {
    const integrations = create();
    const global = skill(
      integrations.globalSkillRoot,
      "skill-creator",
      "User creator",
    );
    expect(
      (await integrations.skills.scan()).skills.find(
        (s) => s.name === "skill-creator",
      )?.filePath,
    ).toBe(global);
    const local = skill(
      join(integrations.workspace, ".agents", "skills"),
      "skill-creator",
      "Project creator",
    );
    expect(
      (await integrations.skills.scan()).skills.find(
        (s) => s.name === "skill-creator",
      )?.filePath,
    ).toBe(local);
  });

  it("loads the built-in into a native Pi session and expands its invocation", async () => {
    const workspace = join(directory, "project");
    const registry = new WorkspaceRegistry(
      new SettingsStore(join(directory, "providers.json")),
      {
        dataDir: join(directory, "data"),
        workspace,
        globalSkillRoot: join(directory, "global"),
        systemSkillRoot: join(
          directory,
          "home",
          ".grimoire",
          "skills",
          ".system",
        ),
      },
    );
    try {
      const service = registry.service();
      const selected = (await service.availableSkills()).find(
        (s) => s.name === "skill-creator",
      )!;
      expect(selected.filePath).toContain(
        ".grimoire/skills/.system/skill-creator/SKILL.md",
      );
      const supervisor = await service.supervisor();
      const thread = await supervisor.createThread();
      await supervisor.sendMessage(thread.metadata.id, {
        content: "/skill:skill-creator Create a project review skill",
      });
      const deadline = Date.now() + 5000;
      while (
        (await supervisor.getThread(thread.metadata.id)).metadata.status ===
        "running"
      ) {
        if (Date.now() > deadline)
          throw new Error("Built-in Skill fixture did not settle");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const snapshot = await supervisor.getThread(thread.metadata.id);
      const user = JSON.stringify(
        snapshot.messages.find((m) => m.role === "user"),
      );
      expect(user).toContain(
        "Create skills that give Grimoire useful, non-obvious guidance",
      );
      expect(user).toContain("Create a project review skill");
      expect(user).toContain(".system/skill-creator");
    } finally {
      await registry.dispose();
    }
  });
});
