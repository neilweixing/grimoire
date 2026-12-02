import type {
  DirectiveFormatter,
  TriggerAdapter,
  TriggerMatcher,
} from "@assistant-ui/react";
import {
  classifySkillQuery,
  formatSkillReference,
  normalizeSkillCommand,
  parseSkillReference,
  type SkillReference,
} from "@grimoire/core";

export type SkillChoice = {
  name: string;
  description: string;
  enabled: boolean;
  filePath: string;
};
// Codex-style trigger. Pi still receives its native `/skill:name` command.
export const SKILL_TRIGGER = "$";

// A Skill command stays on one token; anything after whitespace belongs to the
// task text and must never be replaced when an item is selected.
const TOKEN = /^[^\s:/\\]+$/u;

// Pi recognizes Skill commands only at the beginning of a prompt.
const findSkillTrigger: TriggerMatcher = (text, char, cursor) => {
  if (!text.startsWith(char) || cursor < char.length || cursor > text.length)
    return null;
  const start = char.length;
  const separator = text[start];
  const separated = separator === ":" || separator === " ";
  let endOffset = cursor === start && separated ? start + 1 : cursor;
  if (cursor === start) {
    if (separator !== undefined && !separated && !TOKEN.test(separator))
      return null;
    if (separator === " ") return { query: "", offset: 0, endOffset: start };
    while (endOffset < text.length && TOKEN.test(text[endOffset]!)) endOffset++;
    return { query: "", offset: 0, endOffset };
  }
  // Accept `$name`, `$ name` and `$:name` before the caret.
  const queryStart = separated ? start + 1 : start;
  if (queryStart > cursor) return null;
  const query = text.slice(queryStart, cursor);
  if (query && !TOKEN.test(query)) return null;
  if (query || separator === ":")
    while (endOffset < text.length && TOKEN.test(text[endOffset]!)) endOffset++;
  return { query, offset: 0, endOffset };
};

export function createSkillTriggerMatcher(
  skills: readonly Pick<SkillChoice, "name" | "enabled">[],
): TriggerMatcher {
  return (text, char, cursor) => {
    const match = findSkillTrigger(text, char, cursor);
    if (!match) return null;
    const suffix = text.slice(char.length);
    const query =
      suffix.startsWith(" ") && !match.query
        ? ""
        : (suffix.replace(/^[: ]/u, "").match(/^\S*/u)?.[0] ?? "");
    const kind = classifySkillQuery(query);
    if (kind === "shell") return null;
    if (
      kind === "ambiguous" &&
      !skills.some(
        (skill) =>
          skill.enabled &&
          skill.name.toLowerCase().includes(query.toLowerCase()),
      )
    )
      return null;
    return match;
  };
}

export const matchSkillTrigger = createSkillTriggerMatcher([]);

/** Replace known commands, retaining ordinary dollar-prefixed draft text. */
export function insertSkillCommand(
  text: string,
  selected: SkillReference,
  skills: readonly { name: string; enabled?: boolean }[],
): string {
  const normalized =
    parseSkillReference(text)?.command ?? normalizeSkillCommand(text, skills);
  const command = /^\/skill:\S+[ \t]*/u.exec(normalized);
  const body = command
    ? normalized.slice(command[0].length)
    : /^\$:? *$/u.test(text)
      ? ""
      : text;
  return `${formatSkillReference(selected)}${body ? ` ${body}` : ""}`;
}

export const skillFormatter: DirectiveFormatter = {
  serialize: (item) =>
    formatSkillReference({ name: item.label, filePath: item.id }),
  parse: (text) => [{ kind: "text", text }],
};

export function skillCompletionAdapter(
  skills: readonly SkillChoice[],
): TriggerAdapter {
  const items = skills
    .filter((skill) => skill.enabled)
    .map((skill) => ({
      id: skill.filePath,
      type: "skill",
      label: skill.name,
      description: skill.description,
    }));
  return {
    categories: () => [],
    categoryItems: () => [],
    search: (query) => {
      const needle = query.toLowerCase();
      return items.filter((item) =>
        `${item.label} ${item.description}`.toLowerCase().includes(needle),
      );
    },
  };
}
