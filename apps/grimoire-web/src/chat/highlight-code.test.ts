import { expect, it } from "vitest";
import { highlightCode } from "./highlight-code";

it.each(["js", "typescript", "sql", "json", "powershell", "diff"])(
  "highlights %s and preserves the source",
  async (language) => {
    const code =
      language === "diff"
        ? "-old\n+new\n context\n"
        : 'const value = "你好";\n';
    const tokens = await highlightCode(code, language, "light");
    expect(
      tokens
        .map((line) => line.map((token) => token.content).join(""))
        .join("\n"),
    ).toBe(code);
    expect(tokens.flat().some((token) => token.color)).toBe(true);
  },
);
it("uses different token colors in the two appearances and falls back for unknown languages", async () => {
  const light = await highlightCode("const value = 1", "js", "light");
  const dark = await highlightCode("const value = 1", "js", "dark");
  expect(light.flat().map((token) => token.color)).not.toEqual(
    dark.flat().map((token) => token.color),
  );
  const plain = await highlightCode("<unknown>\n", "not-a-language", "dark");
  expect(
    plain
      .flat()
      .map((token) => token.content)
      .join(""),
  ).toContain("<unknown>");
});
