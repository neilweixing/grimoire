import { z } from "zod";

export const skillSelectionErrorSchema = z.object({
  code: z.literal("skill_selection_changed"),
  error: z.string(),
});

export type SkillReference = { name: string; filePath: string };

const ENV_NAMES = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "PWD",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "TERM",
  "XDG_CONFIG_HOME",
]);

export function classifySkillQuery(
  query: string,
): "skill" | "shell" | "ambiguous" {
  if (
    ENV_NAMES.has(query) ||
    /^\d+$/u.test(query) ||
    ["-", "_"].includes(query) ||
    /^[?#$@*!({]/u.test(query) ||
    /[/\\]/u.test(query)
  )
    return "shell";
  return /^[\d-]/u.test(query) ? "ambiguous" : "skill";
}

function nativeCommand(name: string, suffix: string) {
  return `/skill:${name}${suffix && !suffix.startsWith(" ") ? " " : ""}${suffix}`;
}

export function formatSkillReference(skill: SkillReference): string {
  const path = encodeURI(skill.filePath).replace(
    /[()?#]/gu,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `[$${skill.name}](${path})`;
}

export function parseSkillReference(text: string) {
  const match = /^\[\$([^\s\[\]]+)\]\(([^)\r\n]+)\)(?=\s|$)/u.exec(text);
  if (!match) return undefined;
  try {
    return {
      name: match[1]!,
      filePath: decodeURIComponent(match[2]!),
      endOffset: match[0].length,
      command: nativeCommand(match[1]!, text.slice(match[0].length)),
    };
  } catch {
    return undefined;
  }
}

export class SkillReferenceError extends Error {}

/** Parse the leading alias only; Skill discovery and expansion stay with Pi. */
export function parseSkillAlias(text: string) {
  const match = /^\$(?::| )?([^\s:/\\]+)(?=\s|$)/u.exec(text);
  if (!match) return undefined;
  if (classifySkillQuery(match[1]!) === "shell") return undefined;
  const suffix = text.slice(match[0].length);
  return {
    name: match[1]!,
    command: nativeCommand(match[1]!, suffix),
  };
}

export function normalizeSkillCommand(
  text: string,
  skills: readonly { name: string; filePath?: string; enabled?: boolean }[],
): string {
  const reference = parseSkillReference(text);
  if (reference) {
    const matches = skills.filter(
      (skill) => skill.name === reference.name && skill.enabled !== false,
    );
    if (matches.length !== 1 || matches[0]!.filePath !== reference.filePath)
      throw new SkillReferenceError(
        "The selected Skill is no longer available. Select it again.",
      );
    return reference.command;
  }
  const alias = parseSkillAlias(text);
  return alias &&
    skills.filter(
      (skill) => skill.name === alias.name && skill.enabled !== false,
    ).length === 1
    ? alias.command
    : text;
}
