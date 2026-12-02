import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const defaultSystemSkillRoot = join(
  homedir(),
  ".grimoire",
  "skills",
  ".system",
);

export const builtinSkillNames = [
  "review-agent",
  "skill-creator",
  "skill-installer",
] as const;

/** Built-ins are application-owned; user skills and preferences live elsewhere. */
export function installBuiltinSkills(root: string, globalSkillRoot: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const userSkillsDir = resolve(globalSkillRoot, "skills");
  for (const name of builtinSkillNames) {
    const destination = join(root, name);
    cpSync(
      fileURLToPath(new URL(`./skills/${name}`, import.meta.url)),
      destination,
      { recursive: true },
    );
    if (name === "review-agent") continue;
    const guide = join(destination, "SKILL.md");
    writeFileSync(
      guide,
      `${readFileSync(guide, "utf8")}\n## Resolved Grimoire paths\n\nThe global Skill directory for this installation is ${JSON.stringify(userSkillsDir)}.\nShell HOME is isolated. Use this absolute destination for global Skills,\nand an absolute project destination for project-only Skills. Do not expand\nuser paths with ~ or $HOME. Respect the current permission mode; external\nwrites may require approval.\n`,
    );
    if (name === "skill-installer")
      writeFileSync(
        join(destination, "grimoire-paths.json"),
        JSON.stringify({ userSkillsDir }),
      );
  }
}
