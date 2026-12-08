import { expect, it } from "vitest";
import { parseDiffRows } from "./diff-rows";

it("aligns replacement blocks with unequal lengths and keeps real line numbers", () => {
  const files = parseDiffRows(
    "--- a/file.ts\n+++ b/file.ts\n@@ -10,3 +20,4 @@\n context\n-old\n+new one\n+new two\n last\n",
  )!;
  expect(files[0]).toMatchObject({
    oldName: "a/file.ts",
    newName: "b/file.ts",
  });
  expect(files[0]!.rows.slice(1)).toEqual([
    {
      before: { number: 10, text: "context", kind: "context" },
      after: { number: 20, text: "context", kind: "context" },
    },
    {
      before: { number: 11, text: "old", kind: "removed" },
      after: { number: 21, text: "new one", kind: "added" },
    },
    {
      before: undefined,
      after: { number: 22, text: "new two", kind: "added" },
    },
    {
      before: { number: 12, text: "last", kind: "context" },
      after: { number: 23, text: "last", kind: "context" },
    },
  ]);
  expect(files[0]!.unified.slice(1)).toEqual([
    { kind: "context", oldNumber: 10, newNumber: 20, text: "context" },
    { kind: "removed", oldNumber: 11, text: "old" },
    { kind: "added", newNumber: 21, text: "new one" },
    { kind: "added", newNumber: 22, text: "new two" },
    { kind: "context", oldNumber: 12, newNumber: 23, text: "last" },
  ]);
});
it("keeps file and hunk boundaries independent", () => {
  const files = parseDiffRows(
    "--- a/one\n+++ b/one\n@@ -1 +1 @@\n-before\n+after\n@@ -10 +10 @@\n-ten\n+TEN\n--- a/two\n+++ b/two\n@@ -0,0 +1 @@\n+created\n",
  )!;
  expect(files).toHaveLength(2);
  expect(files[0]!.rows.filter((row) => row.note)).toHaveLength(2);
  expect(files[0]!.rows.at(-1)?.before?.number).toBe(10);
  expect(files[1]!.rows.at(-1)).toMatchObject({
    after: { number: 1, text: "created" },
  });
});
it.each(["-old\n+new\n", "-old\r\n+new\r\n"])(
  "supports bare snippets without file headers (%j)",
  (code) => {
    expect(parseDiffRows(code)?.[0]?.rows[1]).toMatchObject({
      before: { text: "old" },
      after: { text: "new" },
    });
  },
);
it("keeps missing-newline markers without counting them as source lines", () => {
  const rows = parseDiffRows(
    "@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file\n",
  )![0]!.rows;
  expect(rows.at(-1)?.note).toBe("\\ No newline at end of file");
  expect(rows[1]?.after?.number).toBe(1);
});
it.each([
  "not a patch",
  "--- a/file\n+++ b/file\n",
  "@@ invalid\n-broken",
  "diff --git a/x b/x\nBinary files a/x and b/x differ\n",
])(
  "keeps unparseable or non-text patches available as raw source (%j)",
  (code) => {
    expect(parseDiffRows(code)).toBeNull();
  },
);
