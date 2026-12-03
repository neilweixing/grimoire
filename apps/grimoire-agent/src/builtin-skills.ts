import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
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

export function copyBuiltinSkillResources(source: string, destination: string) {
  const directory = lstatSync(destination, { throwIfNoEntry: false });
  if (directory && !directory.isDirectory())
    throw new Error(
      `Built-in Skill destination is not a directory: ${destination}`,
    );
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  chmodSync(destination, 0o700);
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(destination, entry.name);
    if (entry.isDirectory()) copyBuiltinSkillResources(from, to);
    else if (entry.isFile()) {
      const current = lstatSync(to, { throwIfNoEntry: false });
      if (current && (!current.isFile() || current.nlink > 1))
        throw new Error(
          `Built-in Skill destination is not a regular file: ${to}`,
        );
      // MSI resources can be read-only. Their user-owned copies must stay writable.
      if (current) chmodSync(to, 0o600);
      writeFileSync(to, readFileSync(from), { mode: 0o600 });
      chmodSync(to, 0o600 | (lstatSync(from).mode & 0o100));
    } else throw new Error(`Unsupported built-in Skill resource: ${from}`);
  }
}

/** Built-ins are application-owned; user skills and preferences live elsewhere. */
export function installBuiltinSkills(root: string, globalSkillRoot: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const userSkillsDir = resolve(globalSkillRoot, "skills");
  for (const name of builtinSkillNames) {
    const destination = join(root, name);
    copyBuiltinSkillResources(
      fileURLToPath(new URL(`./skills/${name}`, import.meta.url)),
      destination,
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
