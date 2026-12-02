// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { IntegrationSnapshot, PluginCatalog } from "@grimoire/core";
import { Plugins } from "./plugins";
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
  skills: [],
  diagnostics: [],
  tools: [],
  packages: [
    { source: "npm:@scope/alpha@1.2.3", enabled: true },
    { source: "npm:beta@0.9.0", enabled: false },
    { source: "git+https://example.com/repo.git", enabled: true },
  ],
  pendingReloads: 0,
};
const catalog: PluginCatalog = {
  packages: [
    {
      name: "catalog-alpha",
      description: "Demo package",
      version: "2.0.0",
      url: "https://example.com/alpha",
    },
    {
      name: "catalog-beta",
      description: "Demo package",
      version: "0.1.0",
      url: "https://example.com/beta",
    },
  ],
  total: 2,
};

const setNativeValue = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
};

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation((path: string, init?: RequestInit) => {
    if (path.startsWith("/plugins/updates"))
      return Promise.resolve([
        {
          source: "npm:beta@0.9.0",
          displayName: "beta",
          type: "npm",
          scope: "user",
        },
      ]);
    if (path.startsWith("/plugins/catalog")) return Promise.resolve(catalog);
    if (path.startsWith("/plugins") && init?.method === "POST")
      return Promise.resolve(snapshot);
    if (path.startsWith("/integrations")) return Promise.resolve(snapshot);
    return Promise.reject(new Error(`unexpected request: ${path}`));
  });
});

it.each([
  {
    source: "git:git@github.com:org/plugin.git",
    name: "git:git@github.com:org/plugin.git",
  },
  {
    source: "git:ssh://git@github.com/org/plugin",
    name: "git:ssh://git@github.com/org/plugin",
  },
  { source: "./plugins/@scope/plugin", name: "./plugins/@scope/plugin" },
  { source: "npm:@scope/plugin", name: "@scope/plugin" },
])(
  "preserves the name without a version for $source",
  async ({ source, name }) => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === "/integrations")
        return { ...snapshot, packages: [{ source, enabled: true }] };
      if (path.startsWith("/plugins/updates")) return [];
      throw new Error(`unexpected request: ${path}`);
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<Plugins />));
      const card = container.querySelector("article")!;
      expect(card.querySelector("h3")!.textContent).toBe(name);
      expect(card.querySelector(".plugin-catalog-version")!.textContent).toBe(
        "",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  },
);

it("renders installed plugins as cards matching the discover catalog anatomy", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <Plugins />
        </I18nProvider>,
      ),
    );

    // Installed list becomes the shared card grid.
    const installedGrid = document.querySelector(
      ".plugin-catalog-grid",
    ) as HTMLElement;
    expect(installedGrid).toBeTruthy();
    const cards = installedGrid.querySelectorAll("article.plugin-catalog-card");
    expect(cards).toHaveLength(3);

    // Scoped npm source: name and version are split apart.
    const first = cards[0] as HTMLElement;
    expect(first.querySelector("h3")!.textContent).toBe("@scope/alpha");
    expect(first.querySelector(".plugin-catalog-version")!.textContent).toBe(
      "1.2.3",
    );
    expect(first.textContent).toContain("已启用");
    expect(
      [...first.querySelectorAll("button")].map((b) => b.textContent),
    ).toEqual(["停用", "删除"]);

    // Disabled plugin with an available update keeps all three actions.
    const second = cards[1] as HTMLElement;
    expect(second.querySelector("h3")!.textContent).toBe("beta");
    expect(second.querySelector(".plugin-catalog-version")!.textContent).toBe(
      "0.9.0",
    );
    expect(second.textContent).toContain("已停用");
    expect(
      [...second.querySelectorAll("button")].map((b) => b.textContent),
    ).toEqual(["更新", "启用并信任", "删除"]);

    // Git sources keep the full source as name with no version label.
    const third = cards[2] as HTMLElement;
    expect(third.querySelector("h3")!.textContent).toBe(
      "git+https://example.com/repo.git",
    );
    expect(third.querySelector(".plugin-catalog-version")!.textContent).toBe(
      "",
    );

    // The old row layout is gone.
    expect(document.querySelector(".plugin-card")).toBeNull();

    // Capture the shared skeleton classes before switching tabs.
    const installedGridClass = installedGrid.className;
    const installedCardClass = (cards[0] as HTMLElement).className;

    // Toggling still posts the exact original source string.
    const disable = [...first.querySelectorAll("button")].find(
      (button) => button.textContent === "停用",
    )!;
    await act(async () => {
      disable.click();
    });
    expect(apiMock).toHaveBeenCalledWith(
      "/plugins",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"action":"disable"'),
      }),
    );

    // Discover tab renders the same grid and card skeleton.
    await act(async () => {
      (document.getElementById("plugins-discover-tab") as HTMLElement).click();
    });
    const form = document.querySelector(
      'form[role="search"]',
    ) as HTMLFormElement;
    expect(form).toBeTruthy();
    await act(async () => {
      setNativeValue(form.querySelector("input")!, "alpha");
    });
    await act(async () => {
      form.dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    // Tabs render exclusively: the installed grid is replaced, not stacked.
    const grids = [
      ...document.querySelectorAll(".plugin-catalog-grid"),
    ] as HTMLElement[];
    expect(grids).toHaveLength(1);
    expect(grids[0]!.className).toBe(installedGridClass);
    const discoverCards = grids[0]!.querySelectorAll(
      "article.plugin-catalog-card",
    );
    expect(discoverCards).toHaveLength(2);
    const discoverCard = discoverCards[0] as HTMLElement;
    expect(discoverCard.querySelector("h3")!.textContent).toBe("catalog-alpha");
    expect(
      discoverCard.querySelector(".plugin-catalog-version")!.textContent,
    ).toBe("2.0.0");
    expect(discoverCard.querySelector("h3 a")!.getAttribute("href")).toBe(
      "https://example.com/alpha",
    );
    expect(discoverCard.textContent).toContain("信任并安装");
    // Identical card skeleton classes across both tabs.
    expect(discoverCard.className).toBe(installedCardClass);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
