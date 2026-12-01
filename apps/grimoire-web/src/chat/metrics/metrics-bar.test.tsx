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
