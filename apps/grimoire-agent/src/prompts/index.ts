import { agentPrompt } from "./agent.js";
import { demoPrompt } from "./demo.js";
import { planningPrompt } from "./planning.js";
import { responseStylePrompt } from "./response-style.js";
import { titlePrompt } from "./title.js";

type Locale = "zh" | "en";
type PromptScene =
  | { scene: "agent" }
  | { scene: "demo"; locale: Locale }
  | { scene: "response"; basePrompt: string; locale: Locale }
  | { scene: "planning"; basePrompt: string }
  | { scene: "title" };

function responseGuidance(locale: Locale) {
  return `Respond in ${locale === "en" ? "English" : "Simplified Chinese"}.\n\n${responseStylePrompt}`;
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
    case "planning":
      return `${request.basePrompt}\n\n${planningPrompt}`;
    case "title":
      return titlePrompt;
  }
}
