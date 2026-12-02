import { describe, expect, it } from "vitest";
import {
  formatSkillReference,
  normalizeSkillCommand,
  parseSkillReference,
} from "../packages/grimoire-core/src/skill-commands";

const skill = {
  name: "analysis",
  filePath: "/skills/analysis/SKILL.md",
  enabled: true,
};

describe("Skill command identity", () => {
  it.each([
    "HOME",
    "PATH",
    "USER",
    "SHELL",
    "PWD",
    "TMPDIR",
    "TEMP",
    "TMP",
    "LANG",
    "TERM",
    "XDG_CONFIG_HOME",
    "1",
    "12",
    "-",
    "_",
    "?",
    "#",
    "@",
    "*",
    "$",
    "!",
    "{HOME}",
    "(pwd)",
  ])(
    "preserves shell syntax even when a same-named Skill exists: $%s",
    (name) => {
      const input = `$${name} Task`;
      expect(normalizeSkillCommand(input, [{ name, enabled: true }])).toBe(
        input,
      );
    },
  );

  it("allows declared digit-leading and lowercase Skill names", () => {
    for (const name of ["1password", "-review", "home"]) {
      expect(normalizeSkillCommand(`$${name} Task`, [{ name }])).toBe(
        `/skill:${name} Task`,
      );
      expect(normalizeSkillCommand(`$${name} Task`, [])).toBe(`$${name} Task`);
    }
  });

  it("does not resolve an ambiguous plain name", () => {
    expect(
      normalizeSkillCommand("$analysis Task", [
        skill,
        { ...skill, filePath: "/other/SKILL.md" },
      ]),
    ).toBe("$analysis Task");
  });

  it.each([
    "/skills/analysis/SKILL.md",
    "/skills/a (local)/100% #draft/SKILL.md",
    "C:\\Users\\Fixture\\My Skills\\analysis\\SKILL.md",
  ])(
    "round-trips the selected path and leaves expansion to Pi: %s",
    (filePath) => {
      const selected = { ...skill, filePath };
      const reference = formatSkillReference(selected);
      expect(parseSkillReference(`${reference} Task`)).toMatchObject({
        name: selected.name,
        filePath,
      });
      expect(normalizeSkillCommand(`${reference} Task`, [selected])).toBe(
        "/skill:analysis Task",
      );
    },
  );

  it.each([
    [],
    [{ ...skill, enabled: false }],
    [{ ...skill, filePath: "/replacement/SKILL.md" }],
    [{ ...skill, name: "different" }],
    [skill, { ...skill, filePath: "/duplicate/SKILL.md" }],
  ])(
    "rejects stale or ambiguous references without falling back by name",
    (loaded) => {
      expect(() =>
        normalizeSkillCommand(`${formatSkillReference(skill)} Task`, loaded),
      ).toThrow();
    },
  );

  it("allows an explicit selection of a Skill whose name resembles a shell variable", () => {
    const selected = { ...skill, name: "HOME" };
    expect(
      normalizeSkillCommand(`${formatSkillReference(selected)} Task`, [
        selected,
      ]),
    ).toBe("/skill:HOME Task");
  });

  it.each([
    "[$analysis](%invalid) Task",
    "[$analysis](/path/SKILL.md",
    "Explain [$analysis](/skills/analysis/SKILL.md)",
  ])("does not interpret malformed or non-leading references: %s", (text) =>
    expect(parseSkillReference(text)).toBeUndefined(),
  );
});
