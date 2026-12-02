import { parseSkillAlias, parseSkillReference } from "./skill-commands.js";

/** Match native Skill expansion without confusing another command or query. */
export function matchesInputEcho(actual: string, original: string): boolean {
  if (actual === original) return true;
  const reference = parseSkillReference(original);
  if (
    reference &&
    actual.startsWith("<skill ") &&
    !actual.startsWith(
      `<skill name="${reference.name}" location="${reference.filePath}">\n`,
    )
  )
    return false;
  original =
    reference?.command ?? parseSkillAlias(original)?.command ?? original;
  if (actual === original) return true;
  if (!original.startsWith("/skill:")) return false;
  const space = original.indexOf(" ");
  const name = space === -1 ? original.slice(7) : original.slice(7, space);
  const args = space === -1 ? "" : original.slice(space + 1).trim();
  return (
    actual.startsWith(`<skill name="${name}" location="`) &&
    /^<skill name="[^"]+" location="[^"]+">\n/.test(actual) &&
    actual.endsWith(`\n</skill>${args ? `\n\n${args}` : ""}`)
  );
}
