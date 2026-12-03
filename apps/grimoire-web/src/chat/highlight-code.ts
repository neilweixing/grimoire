import type { ThemedToken } from "shiki";

export async function highlightCode(
  code: string,
  language: string,
  appearance: "light" | "dark",
): Promise<ThemedToken[][]> {
  const { codeToTokens, bundledLanguages } = await import("shiki");
  const lang = language.toLowerCase();
  const result = await codeToTokens(code, {
    lang: Object.hasOwn(bundledLanguages, lang)
      ? (lang as keyof typeof bundledLanguages)
      : "text",
    theme: appearance === "dark" ? "one-dark-pro" : "github-light",
  });
  return result.tokens;
}
