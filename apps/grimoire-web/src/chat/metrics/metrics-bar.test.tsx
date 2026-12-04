// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { summarizeConversation } from "@grimoire/core";
import { MetricsBar } from "./metrics-bar";
import { I18nProvider } from "../../i18n/i18n";

const fixture = vi.hoisted(() => ({ language: "zh" as "zh" | "en" }));
vi.mock("../../settings/preferences", () => ({
  useUserPreferences: () => ({
    preferences: { language: fixture.language },
    update: vi.fn(),
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each(["zh", "en"] as const)(
  "distinguishes missing, explicit zero and partial cache statistics in %s",
  async (language) => {
    fixture.language = language;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const metrics = summarizeConversation([]);
    const render = (cacheHitRate: number | null, cacheComplete: boolean) =>
      act(async () =>
        root.render(
          <I18nProvider>
            <MetricsBar metrics={{ ...metrics, cacheHitRate, cacheComplete }} />
          </I18nProvider>,
        ),
      );
    try {
      await render(null, false);
      expect(
        container
          .querySelectorAll('[role="group"]')[1]!
          .getAttribute("aria-label"),
      ).toContain(language === "zh" ? "缓存命中 -" : "cache hit -");
      expect(container.textContent).not.toContain("0%");
      await render(0, true);
      expect(container.textContent).toContain("0%");
      expect(container.textContent).not.toContain(
        language === "zh" ? "部分" : "partial",
      );
      await render(0.6, false);
      const groups = container.querySelectorAll<HTMLElement>('[role="group"]');
      expect(groups[1]!.getAttribute("aria-label")).toContain("60%");
      expect(groups[1]!.getAttribute("aria-label")).toContain(
        language === "zh" ? "部分" : "partial",
      );
      groups[1]!.focus();
      expect(document.activeElement).toBe(groups[1]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  },
);

it.each(["zh", "en"] as const)(
  "shows the project branch and missing placeholder without turn or step counts in %s",
  async (language) => {
    fixture.language = language;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const metrics = {
      ...summarizeConversation([]),
      rounds: 42,
      steps: 99,
      tokensPerSecond: 18.5,
    };
    const render = (branch: string | null) =>
      act(async () =>
        root.render(
          <I18nProvider>
            <MetricsBar metrics={metrics} branch={branch} />
          </I18nProvider>,
        ),
      );
    try {
      const name = "feature/very-long-project-branch-name";
      await render(name);
      const groups = container.querySelectorAll<HTMLElement>('[role="group"]');
      expect(groups[0]!.getAttribute("aria-label")).toBe("18.5 tok/s");
      expect(groups[3]!.textContent).toBe(name);
      expect(groups[3]!.getAttribute("aria-label")).toBe(
        `${language === "zh" ? "Git 分支" : "Git branch"}: ${name}`,
      );
      groups[3]!.focus();
      expect(document.activeElement).toBe(groups[3]);
      expect(container.textContent).not.toContain("42");
      expect(container.textContent).not.toContain("99");
      await render(null);
      expect(container.querySelectorAll('[role="group"]')[3]!.textContent).toBe(
        "-",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  },
);
