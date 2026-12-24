import { agentPrompt } from "./agent.js";
import { demoPrompt } from "./demo.js";
import { responseStylePrompt } from "./response-style.js";
import { titlePrompt } from "./title.js";

type Locale = "zh" | "en";
type PromptScene =
  | { scene: "agent" }
  | { scene: "demo"; locale: Locale }
  | { scene: "response"; basePrompt: string; locale: Locale }
  | { scene: "title" };

function responseGuidance(locale: Locale) {
  return `Respond in ${locale === "en" ? "English" : "Simplified Chinese"}.\n\n${responseStylePrompt}`;
}

export function formatProjectFoldersPrompt(
  primary: string,
  additionalPaths: readonly string[],
): string {
  if (!additionalPaths.length) return "";
  return [
    "Project folders:",
    `- Primary (default working directory): ${primary}`,
    ...additionalPaths.map((path) => `- Additional: ${path}`),
    "Relative paths resolve against the primary folder. Use absolute paths when reading, searching, or editing files in additional folders.",
  ].join("\n");
}

/** Keep Pi's assembled prompt intact when appending application guidance. */
export function loadSystemPrompt(request: PromptScene): string {
  switch (request.scene) {
    case "agent":
      return agentPrompt;
    case "demo":
      return `${demoPrompt}\n\n${responseGuidance(request.locale)}`;
    case "response":
      return `${request.basePrompt}\n\n${responseGuidance(request.locale)}`;
    case "title":
      return titlePrompt;
  }
}
