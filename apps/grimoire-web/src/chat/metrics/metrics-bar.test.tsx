// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MetricsBar } from "./metrics-bar";
import type { PiMetrics } from "./pi-metrics";
import { I18nProvider } from "../../i18n/i18n";

const fixture = vi.hoisted(() => ({ language: "zh" as "zh" | "en" }));
vi.mock("../../settings/preferences", () => ({
  useUserPreferences: () => ({
    preferences: { language: fixture.language },
    update: vi.fn(),
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each(["zh", "en"] as const)("shows three groups in %s", async (language) => {
  fixture.language = language;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (metrics: PiMetrics, branch?: string) =>
    act(async () =>
      root.render(
        <I18nProvider>
          <MetricsBar metrics={metrics} branch={branch} />
        </I18nProvider>,
      ),
    );
  try {
    const branch = "feat/sidebar-scroll-navigation";
    await render(
      {
        totalTokens: 9_500_000,
        latestCacheHitRate: 0.918,
        contextUsedPercent: 34.5,
      },
      branch,
    );
    const groups = container.querySelectorAll<HTMLElement>('[role="group"]');
    expect(groups).toHaveLength(3);
    expect(groups[0]!.textContent).toBe(
      `9.5M tok · ${language === "zh" ? "缓存命中" : "cache hit"} 91.8%`,
    );
    expect(groups[0]!.getAttribute("aria-label")).toContain(
      language === "zh" ? "最近一次缓存命中" : "latest cache hit",
    );
    expect(groups[1]!.textContent).toBe("34.5%");
    expect(groups[1]!.getAttribute("aria-label")).toBe(
      `${language === "zh" ? "上下文" : "context"} 34.5%`,
    );
    expect(groups[2]!.getAttribute("aria-label")).toContain(branch);
    await act(async () => groups[2]!.focus());
    expect(document.activeElement).toBe(groups[2]);
    await render({
      totalTokens: null,
      latestCacheHitRate: null,
      contextUsedPercent: null,
    });
    expect(groups[0]!.textContent).toBe(
      `— tok · ${language === "zh" ? "缓存命中" : "cache hit"} —`,
    );
    expect(groups[1]!.textContent).toBe("—");
    expect(groups[2]!.textContent).toBe("-");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
