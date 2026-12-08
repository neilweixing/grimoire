import { parsePatch, type StructuredPatchHunk } from "diff";

export type DiffLine = {
  number: number;
  text: string;
  kind: "context" | "removed" | "added";
};
export type DiffRow = { before?: DiffLine; after?: DiffLine; note?: string };
export type UnifiedDiffLine = {
  oldNumber?: number;
  newNumber?: number;
  text: string;
  kind: "context" | "removed" | "added" | "note";
};

function hunkUnifiedLines(hunk: StructuredPatchHunk): UnifiedDiffLine[] {
  const lines: UnifiedDiffLine[] = [
    {
      kind: "note",
      text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    },
  ];
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  for (const line of hunk.lines) {
    if (line.startsWith("-")) {
      lines.push({
        kind: "removed",
        oldNumber: oldLine++,
        text: line.slice(1),
      });
    } else if (line.startsWith("+")) {
      lines.push({
        kind: "added",
        newNumber: newLine++,
        text: line.slice(1),
      });
    } else if (line.startsWith("\\")) {
      lines.push({ kind: "note", text: line });
    } else {
      lines.push({
        kind: "context",
        oldNumber: oldLine++,
        newNumber: newLine++,
        text: line.slice(1),
      });
    }
  }
  return lines;
}

function hunkRows(hunk: StructuredPatchHunk): DiffRow[] {
  const rows: DiffRow[] = [
    {
      note: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    },
  ];
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  let before: DiffLine[] = [];
  let after: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(before.length, after.length); i++)
      rows.push({ before: before[i], after: after[i] });
    before = [];
    after = [];
  };
  for (const line of hunk.lines) {
    if (line.startsWith("-"))
      before.push({ number: oldLine++, text: line.slice(1), kind: "removed" });
    else if (line.startsWith("+"))
      after.push({ number: newLine++, text: line.slice(1), kind: "added" });
    else if (line.startsWith("\\")) {
      flush();
      rows.push({ note: line });
    } else {
      flush();
      rows.push({
        before: { number: oldLine++, text: line.slice(1), kind: "context" },
        after: { number: newLine++, text: line.slice(1), kind: "context" },
      });
    }
  }
  flush();
  return rows;
}

/** Parse complete patches and small +/- snippets without manufacturing missing context. */
export function parseDiffRows(code: string) {
  try {
    let files = parsePatch(code);
    if (!files.some((file) => file.hunks.length)) {
      if (/^(?:--- |\+\+\+ |diff --git )/m.test(code)) return null;
      const lines = code.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
      if (
        !lines.some((line) => /^[+-]/.test(line)) ||
        lines.some((line) => !/^[ +\-\\]/.test(line))
      )
        return null;
      const oldCount = lines.filter((line) => /^[ -]/.test(line)).length;
      const newCount = lines.filter((line) => /^[ +]/.test(line)).length;
      files = parsePatch(
        `@@ -${oldCount ? 1 : 0},${oldCount} +${newCount ? 1 : 0},${newCount} @@\n${lines.join("\n")}\n`,
      );
    }
    if (
      !files.length ||
      files.some(
        (file) =>
          !file.hunks.length ||
          file.hunks.some(
            (hunk) =>
              ![
                hunk.oldStart,
                hunk.oldLines,
                hunk.newStart,
                hunk.newLines,
              ].every((n) => Number.isSafeInteger(n) && n >= 0),
          ),
      )
    )
      return null;
    return files.map((file) => ({
      oldName: file.oldFileName,
      newName: file.newFileName,
      rows: file.hunks.flatMap(hunkRows),
      unified: file.hunks.flatMap(hunkUnifiedLines),
    }));
  } catch {
    return null;
  }
}
