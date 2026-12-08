import { describe, expect, it } from "vitest";
import {
  formatToolOutput,
  presentToolInput,
  toolActivityKind,
  summarizeToolActivity,
} from "../apps/grimoire-web/src/chat/tool-presentation";

describe("tool presentation", () => {
  it("keeps commands intact while shortening file targets and removing URL credentials", () => {
    expect(
      summarizeToolActivity("bash", { command: "long script with arguments" }),
    ).toEqual({ kind: "command", target: "long script with arguments" });
    expect(
      summarizeToolActivity("read", { path: "/project/src/file.ts" }),
    ).toEqual({ kind: "read", target: "file.ts" });
    expect(
      summarizeToolActivity("edit", { path: "C:\\project\\src\\file.ts" }),
    ).toEqual({ kind: "edit", target: "file.ts" });
    expect(
      summarizeToolActivity("read", {
        path: "/project/.agents/skills/review/SKILL.md",
      }),
    ).toEqual({ kind: "skill", target: "review" });
    expect(
      summarizeToolActivity("browser_navigate", {
        url: "https://user:password@example.com/path?key=secret",
      }),
    ).toEqual({ kind: "browser", target: "example.com/path" });
    expect(
      summarizeToolActivity("grep", {
        pattern: "searchTarget",
        path: "apps/src",
      }),
    ).toEqual({ kind: "read", target: "searchTarget · src" });
    expect(summarizeToolActivity("find", { pattern: "*.ts" })).toEqual({
      kind: "read",
      target: "*.ts",
    });
  });
  it("preserves the full command in activity descriptions, including pipelines and Windows commands", () => {
    const command = "git status && git branch --show-current && ls";
    expect(summarizeToolActivity("bash", { command }).target).toBe(command);
    const windows = "Get-ChildItem | Select-Object Name";
    expect(
      summarizeToolActivity("powershell", { command: windows }).target,
    ).toBe(windows);
    expect(summarizeToolActivity("bash", {})).toEqual({ kind: "command" });
  });
  it("groups native operations without guessing the purpose of external tools", () => {
    expect(["bash", "shell", "powershell"].map(toolActivityKind)).toEqual([
      "command",
      "command",
      "command",
    ]);
    expect(toolActivityKind("read")).toBe("read");
    expect(toolActivityKind("edit")).toBe("edit");
    expect(toolActivityKind("browser_click")).toBe("browser");
    expect(toolActivityKind("browser_scroll")).toBe("browser");
    expect(toolActivityKind("browser_press_key")).toBe("browser");
    expect(toolActivityKind("browser_select")).toBe("browser");
    expect(toolActivityKind("browser_hover")).toBe("browser");
    expect(toolActivityKind("browser_page_action")).toBe("browser");
    expect(toolActivityKind("browser_wait")).toBe("browser");
    expect(toolActivityKind("browser_screenshot")).toBe("browser");
    expect(toolActivityKind("browser_console")).toBe("browser");
    expect(toolActivityKind("browser_network")).toBe("browser");
    expect(toolActivityKind("external_api")).toBe("tool");
  });
  it("summarizes new browser interaction tools without exposing typed text in summary", () => {
    expect(
      summarizeToolActivity("browser_page_action", { action: "reload" }),
    ).toEqual({ kind: "browser", target: "reload" });
    expect(
      summarizeToolActivity("browser_press_key", { key: "Enter" }),
    ).toEqual({ kind: "browser", target: "Enter" });
    expect(
      summarizeToolActivity("browser_scroll", { direction: "down" }),
    ).toEqual({ kind: "browser", target: "down" });
    expect(summarizeToolActivity("browser_wait", { text: "Loaded" })).toEqual({
      kind: "browser",
      target: "Loaded",
    });
    expect(
      presentToolInput("browser_page_action", { action: "back" }).summary,
    ).toBe("browser_page_action · back");
    expect(
      presentToolInput("browser_press_key", { key: "Escape" }).summary,
    ).toBe("browser_press_key · Escape");
    expect(presentToolInput("browser_scroll", { to: "bottom" }).summary).toBe(
      "browser_scroll · bottom",
    );
    expect(
      presentToolInput("browser_wait", { textGone: "Loading..." }).summary,
    ).toBe("browser_wait · Loading...");
    expect(
      summarizeToolActivity("browser_screenshot", { fullPage: true }),
    ).toEqual({ kind: "browser", target: "full page" });
    expect(
      summarizeToolActivity("browser_console", { level: "error" }),
    ).toEqual({ kind: "browser", target: "error" });
    expect(
      summarizeToolActivity("browser_network", { urlContains: "/api/items" }),
    ).toEqual({ kind: "browser", target: "/api/items" });
    expect(
      presentToolInput("browser_screenshot", { fullPage: true }).summary,
    ).toBe("browser_screenshot · full page");
    expect(presentToolInput("browser_console", { level: "warn" }).summary).toBe(
      "browser_console · warn",
    );
    expect(
      presentToolInput("browser_network", { onlyFailed: true }).summary,
    ).toBe("browser_network · failed");
    expect(
      presentToolInput("browser_type", {
        url: "https://example.com/login",
        text: "secret-password",
      }).summary,
    ).toBe("browser_type · https://example.com/login");
  });
  it.each(["bash", "shell", "powershell"])(
    "shows %s commands as terminal input without JSON quoting",
    (name) => {
      expect(presentToolInput(name, { command: "printf 'hello\\n'" })).toEqual({
        shell: true,
        summary: "printf 'hello\\n'",
        input: "$ printf 'hello\\n'",
      });
    },
  );
  it("keeps additional shell parameters available in the expanded input", () => {
    const view = presentToolInput("shell", { command: "ls", timeout: 30 });
    expect(view.summary).toBe("ls");
    expect(view.input).toContain('"timeout": 30');
  });
  it("keeps file paths and generic tool parameters readable without losing fields", () => {
    const args = { path: "/project/file.ts", offset: 4 };
    const view = presentToolInput("read", args);
    expect(view.shell).toBe(false);
    expect(view.summary).toBe("read · /project/file.ts");
    expect(JSON.parse(view.input)).toEqual(args);
  });
  it("handles partial streaming arguments without inventing a command", () => {
    expect(presentToolInput("bash", {}).shell).toBe(false);
    expect(presentToolInput("mcp_list", {}).summary).toBe("mcp_list");
    expect(presentToolInput("todo", { action: "update", id: "" }).summary).toBe(
      "todo · update",
    );
  });
  it("preserves multiline output and error text exactly", () => {
    const output = "Error: not found\n  at task\n<script>literal</script>";
    expect(formatToolOutput(output)).toBe(output);
  });
  it("formats structured output and distinguishes absent, empty and null results", () => {
    expect(JSON.parse(formatToolOutput({ count: 0 }))).toEqual({ count: 0 });
    expect(formatToolOutput(undefined)).toBe("");
    expect(formatToolOutput("")).toBe("");
    expect(formatToolOutput(null)).toBe("null");
  });
});
