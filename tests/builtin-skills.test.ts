import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { copyBuiltinSkillResources } from "../apps/grimoire-agent/src/builtin-skills";

it("creates writable Skill resources from read-only installer files and repairs existing copies", () => {
  const root = mkdtempSync(join(tmpdir(), "grimoire-readonly-skills-"));
  const source = join(root, "source");
  const destination = join(root, "destination");
  mkdirSync(join(source, "references"), { recursive: true });
  const guide = join(source, "SKILL.md");
  const reference = join(source, "references", "guide.md");
  writeFileSync(guide, "Bundled instructions");
  writeFileSync(reference, "Bundled reference");
  chmodSync(guide, 0o444);
  chmodSync(reference, 0o444);
  chmodSync(join(source, "references"), 0o555);
  try {
    copyBuiltinSkillResources(source, destination);
    writeFileSync(join(destination, "SKILL.md"), "Resolved instructions");
    writeFileSync(
      join(destination, "references", "new.md"),
      "Writable directory",
    );
    chmodSync(join(destination, "SKILL.md"), 0o444);
    chmodSync(join(destination, "references", "guide.md"), 0o444);
    chmodSync(join(destination, "references"), 0o555);
    copyBuiltinSkillResources(source, destination);
    expect(readFileSync(join(destination, "SKILL.md"), "utf8")).toBe(
      "Bundled instructions",
    );
    writeFileSync(join(destination, "SKILL.md"), "Resolved again");
    writeFileSync(join(destination, "references", "new.md"), "Still writable");
  } finally {
    for (const path of [source, destination]) {
      try {
        chmodSync(join(path, "references"), 0o755);
      } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  }
});
