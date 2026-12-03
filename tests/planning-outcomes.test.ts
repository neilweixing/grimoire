import { expect, it } from "vitest";
import { isRecoverableShellResult } from "../apps/grimoire-agent/src/extensions/planning/tool-outcome";

const result = (toolName: string, exit_code: number, text = "") => ({
  toolName,
  structuredContent: { exit_code },
  content: [{ type: "text" as const, text }],
});
it.each(["bash", "powershell"])(
  "keeps normal %s exit outcomes recoverable without masking tool errors",
  (tool) => {
    expect(
      isRecoverableShellResult(result(tool, 1, "Command exited with code 1")),
    ).toBe(true);
    expect(isRecoverableShellResult(result(tool, 2, "Invalid arguments"))).toBe(
      true,
    );
  },
);
it.each([
  "Grimoire sandbox: project-external writes require approval.",
  "Permission denied",
  "Operation not permitted",
  "Access is denied",
  "Read-only file system",
])("does not treat a permission failure as an ordinary exit: %s", (message) => {
  expect(isRecoverableShellResult(result("bash", 1, message))).toBe(false);
});
it.each([126, 127, 130, 137, 143, 0, -1, 1.5])(
  "does not recover an invalid, launch, or signal exit (%s)",
  (code) => {
    expect(isRecoverableShellResult(result("bash", code))).toBe(false);
  },
);
it("does not infer shell exits from exception text or unrelated tools", () => {
  expect(
    isRecoverableShellResult({
      toolName: "bash",
      content: [
        { type: "text", text: "timeout:60; Command exited with code 1" },
      ],
    }),
  ).toBe(false);
  expect(isRecoverableShellResult(result("write", 1))).toBe(false);
  expect(isRecoverableShellResult(result("mcp__shell", 1))).toBe(false);
});
