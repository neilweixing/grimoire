import type { ToolResultEvent } from "@earendil-works/pi-coding-agent";

/** A normal shell exit is data for the model; execution/permission failures stop work. */
export function isRecoverableShellResult(
  event: Pick<ToolResultEvent, "toolName" | "structuredContent" | "content">,
) {
  if (event.toolName !== "bash" && event.toolName !== "powershell")
    return false;
  const value = event.structuredContent;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("exit_code" in value)
  )
    return false;
  const code = value.exit_code;
  if (
    typeof code !== "number" ||
    !Number.isInteger(code) ||
    code < 1 ||
    code > 125
  )
    return false;
  const output = event.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  return !/Grimoire sandbox:|permission denied|operation not permitted|access (?:is )?denied|read-only file system/i.test(
    output,
  );
}
