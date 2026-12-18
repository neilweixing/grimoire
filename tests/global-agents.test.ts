import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_GLOBAL_AGENTS_BYTES,
  readGlobalAgentsFile,
  resolveGlobalAgentsFile,
} from "../apps/grimoire-agent/src/integrations/global-agents";

let directory: string;
afterEach(() => rmSync(directory, { recursive: true, force: true }));

describe("global AGENTS.md reader", () => {
  it("resolves one file under the application data directory", () => {
    directory = mkdtempSync(join(tmpdir(), "grimoire-global-agents-"));
    expect(resolveGlobalAgentsFile(directory)).toBe(
      join(directory, "AGENTS.md"),
    );
  });

  it("treats missing, empty, and whitespace-only files as inactive", () => {
    directory = mkdtempSync(join(tmpdir(), "grimoire-global-agents-"));
    const missing = readGlobalAgentsFile(join(directory, "AGENTS.md"));
    expect(missing).toEqual({
      path: join(directory, "AGENTS.md"),
      signature: "missing",
    });
    for (const [index, content] of ["", " \n\t\n"].entries()) {
      const path = join(directory, `empty-${index}.md`);
      writeFileSync(path, content);
      expect(readGlobalAgentsFile(path)).toEqual({
        path,
        signature: "empty",
      });
    }
  });

  it("normalizes BOM and line endings while keeping a content hash", () => {
    directory = mkdtempSync(join(tmpdir(), "grimoire-global-agents-"));
    const path = join(directory, "AGENTS.md");
    writeFileSync(path, "\uFEFFFirst rule\r\nSecond rule\rThird rule");
    const first = readGlobalAgentsFile(path);
    expect(first.content).toBe("First rule\nSecond rule\nThird rule");
    expect(first.issue).toBeUndefined();
    expect(first.signature).toMatch(/^sha256:[0-9a-f]{64}$/);

    writeFileSync(path, "First rule\nSecond rule\nThird rule");
    expect(readGlobalAgentsFile(path).signature).toBe(first.signature);

    writeFileSync(path, "Updated rule");
    expect(readGlobalAgentsFile(path).signature).not.toBe(first.signature);
  });

  it("accepts a file at the size limit and rejects oversized content", () => {
    directory = mkdtempSync(join(tmpdir(), "grimoire-global-agents-"));
    const path = join(directory, "AGENTS.md");
    writeFileSync(path, "a".repeat(MAX_GLOBAL_AGENTS_BYTES));
    expect(readGlobalAgentsFile(path).content).toHaveLength(
      MAX_GLOBAL_AGENTS_BYTES,
    );

    writeFileSync(path, "a".repeat(MAX_GLOBAL_AGENTS_BYTES + 1));
    const oversized = readGlobalAgentsFile(path);
    expect(oversized.content).toBeUndefined();
    expect(oversized.issue?.message).toContain("64 KiB");
  });

  it("rejects directories", () => {
    directory = mkdtempSync(join(tmpdir(), "grimoire-global-agents-"));
    const folder = join(directory, "AGENTS.md");
    mkdirSync(folder);
    expect(readGlobalAgentsFile(folder).issue?.message).toContain(
      "regular files",
    );
  });

  it.skipIf(process.platform === "win32")(
    "rejects symlinks without reading their targets",
    () => {
      directory = mkdtempSync(join(tmpdir(), "grimoire-global-agents-"));
      const target = join(directory, "target.md");
      writeFileSync(target, "Symlink target");
      const link = join(directory, "link.md");
      symlinkSync(target, link);
      const linked = readGlobalAgentsFile(link);
      expect(linked.content).toBeUndefined();
      expect(linked.issue?.message).toContain("symlink");
      expect(linked.issue?.message).not.toContain("Symlink target");
    },
  );
});
