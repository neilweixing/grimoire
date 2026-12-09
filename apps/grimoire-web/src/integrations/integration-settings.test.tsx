// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { IntegrationSnapshot } from "@grimoire/core";
import { IntegrationSettings } from "./integration-settings";
import { I18nProvider } from "../i18n/i18n";
const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../shared/api/api", () => ({ api: apiMock }));
const fixture = vi.hoisted(() => ({ language: "zh" as "zh" | "en" }));
vi.mock("../settings/preferences", () => ({
  useUserPreferences: () => ({
    preferences: { language: fixture.language },
    update: vi.fn(),
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const snapshot: IntegrationSnapshot = {
  config: { mcp: { mcpServers: {} }, skillPaths: [], disabledSkills: [] },
  skills: [
    {
      name: "demo",
      description: "Fixture skill",
      filePath: "/tmp/demo/SKILL.md",
      enabled: true,
      modelInvocable: true,
    },
  ],
  diagnostics: [
    {
      message: "description is required",
      path: "/tmp/broken/SKILL.md",
      source: "skills",
    },
    { message: "demo: connection refused", source: "mcp" },
    { message: "web config invalid", source: "plugins" },
    { message: "legacy issue" },
  ],
  tools: [],
  plugins: [],
  pendingReloads: 0,
};
beforeEach(() => {
  fixture.language = "zh";
  apiMock.mockReset();
  apiMock.mockResolvedValue(snapshot);
});
async function mount(section: "mcp" | "skills") {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <I18nProvider>
        <IntegrationSettings section={section} />
      </I18nProvider>,
    ),
  );
  return {
    container,
    close: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}
const alertTexts = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="alert"]')].map(
    (issue) => issue.textContent ?? "",
  );
it("shows skill issues with their paths only on the Skills tab", async () => {
  const { container, close } = await mount("skills");
  try {
    const texts = alertTexts(container);
    expect(
      texts.some(
        (text) =>
          text.includes("description is required") &&
          text.includes("/tmp/broken/SKILL.md"),
      ),
    ).toBe(true);
    expect(texts.some((text) => text.includes("legacy issue"))).toBe(true);
    expect(
      texts.some((text) => text.includes("demo: connection refused")),
    ).toBe(false);
    expect(texts.some((text) => text.includes("web config invalid"))).toBe(
      false,
    );
  } finally {
    await close();
  }
});
it("shows MCP and legacy issues only on the MCP tab", async () => {
  const { container, close } = await mount("mcp");
  try {
    const texts = alertTexts(container);
    expect(
      texts.some((text) => text.includes("demo: connection refused")),
    ).toBe(true);
    expect(texts.some((text) => text.includes("legacy issue"))).toBe(true);
    expect(texts.some((text) => text.includes("description is required"))).toBe(
      false,
    );
    expect(texts.some((text) => text.includes("/tmp/broken/SKILL.md"))).toBe(
      false,
    );
    expect(texts.some((text) => text.includes("web config invalid"))).toBe(
      false,
    );
  } finally {
    await close();
  }
});
