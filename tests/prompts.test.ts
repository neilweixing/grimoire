import { describe, expect, it } from "vitest";
import {
  formatProjectFoldersPrompt,
  loadSystemPrompt,
} from "../apps/grimoire-agent/src/prompts/index";
import { agentPrompt } from "../apps/grimoire-agent/src/prompts/agent";
import { demoPrompt } from "../apps/grimoire-agent/src/prompts/demo";
import { responseStylePrompt } from "../apps/grimoire-agent/src/prompts/response-style";
import { titlePrompt } from "../apps/grimoire-agent/src/prompts/title";
import { createGrimoireAgent } from "../apps/grimoire-agent/src/providers/agent";

describe("system prompt scenes", () => {
  it("keeps the native base separate from per-run extension guidance", () => {
    const base = loadSystemPrompt({ scene: "agent" });
    expect(base).toBe(agentPrompt);
    expect(base).not.toContain(responseStylePrompt);
    expect(base).not.toContain(titlePrompt);
  });

  it("includes ASCII wireframe guidance in response style without leaking into base or title prompts", () => {
    expect(responseStylePrompt).toContain("```text");
    expect(responseStylePrompt).toContain("```mermaid");
    const response = loadSystemPrompt({
      scene: "response",
      basePrompt: "Native context",
      locale: "zh",
    });
    expect(response).toContain("```text");
    expect(loadSystemPrompt({ scene: "agent" })).not.toContain("```text");
    expect(loadSystemPrompt({ scene: "title" })).not.toContain("```text");
  });

  it("preserves native resources and extension instructions when composing a run", () => {
    const native =
      "Native context\n\n<available_skills>Fixture</available_skills>\nThird-party instructions\n";
    const prompt = loadSystemPrompt({
      scene: "response",
      basePrompt: native,
      locale: "en",
    });
    expect(prompt.startsWith(native)).toBe(true);
    expect(prompt.split(responseStylePrompt)).toHaveLength(2);
    expect(prompt).not.toContain(titlePrompt);
    expect(prompt).not.toContain(demoPrompt);
  });

  it("keeps locale and response instructions local to each agent", () => {
    const english = createGrimoireAgent(undefined, "en");
    const chinese = createGrimoireAgent(undefined, "zh");
    for (const [agent, language, other] of [
      [english, "English", "Simplified Chinese"],
      [chinese, "Simplified Chinese", "English"],
    ] as const) {
      expect(agent.state.systemPrompt).toContain(demoPrompt);
      expect(agent.state.systemPrompt).toContain(responseStylePrompt);
      expect(agent.state.systemPrompt).toContain(`Respond in ${language}.`);
      expect(agent.state.systemPrompt).not.toContain(`Respond in ${other}.`);
      expect(agent.state.systemPrompt).not.toContain(titlePrompt);
    }
    expect(english.state.systemPrompt).toBe(
      loadSystemPrompt({ scene: "demo", locale: "en" }),
    );
  });

  it("isolates title generation from conversation and locale guidance", () => {
    loadSystemPrompt({ scene: "demo", locale: "zh" });
    const prompt = loadSystemPrompt({ scene: "title" });
    expect(prompt).toBe(titlePrompt);
    for (const unrelated of [agentPrompt, demoPrompt, responseStylePrompt])
      expect(prompt).not.toContain(unrelated);
    expect(prompt).not.toContain("Respond in");
  });

  it("formats additional project folders without altering single-folder prompts", () => {
    expect(formatProjectFoldersPrompt("/primary", [])).toBe("");
    const text = formatProjectFoldersPrompt("/primary", ["/backend", "/docs"]);
    expect(text).toContain("Primary (default working directory): /primary");
    expect(text).toContain("Additional: /backend");
    expect(text).toContain("Additional: /docs");
  });
});
