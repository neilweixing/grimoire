// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { IntegrationSnapshot } from "@grimoire/core";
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
  plugins: [
    {
      id: "memory",
      version: "0.4.2",
      installedVersion: "0.4.2",
      status: "ready",
      enabled: false,
    },
    {
      id: "web-access",
      version: "0.48.0",
      installedVersion: "0.48.0",
      status: "ready",
      enabled: true,
    },
  ],
  pendingReloads: 0,
};
beforeEach(() => {
  fixture.language = "zh";
  apiMock.mockReset();
  apiMock.mockResolvedValue(snapshot);
});
async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <I18nProvider>
        <Plugins />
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
it.each(["zh", "en"] as const)(
  "shows only bundled switches and never requests a package catalog or updates (%s)",
  async (language) => {
    fixture.language = language;
    const { container, close } = await mount();
    try {
      const switches = container.querySelectorAll('[role="switch"]');
      expect(switches).toHaveLength(2);
      expect(switches[0]!.getAttribute("aria-label")).toBe(
        language === "zh" ? "记忆" : "Memory",
      );
      expect(switches[1]!.getAttribute("aria-checked")).toBe("true");
      expect(container.querySelectorAll("button")).toHaveLength(2);
      expect(container.querySelector('[role="tablist"],form,a')).toBeNull();
      expect(apiMock.mock.calls.map(([path]) => path)).toEqual([
        "/integrations",
      ]);
      expect(container.textContent).toContain("0.4.2");
      expect(container.textContent).toContain("0.48.0");
    } finally {
      await close();
    }
  },
);
it("waits for server confirmation, prevents duplicate changes and shows deferred reloads", async () => {
  const { container, close } = await mount();
  let resolve!: (value: IntegrationSnapshot) => void;
  apiMock.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  try {
    const memory = container.querySelector(
      '[role="switch"]',
    ) as HTMLButtonElement;
    await act(async () => {
      memory.focus();
      memory.click();
      memory.click();
    });
    expect(memory.disabled).toBe(true);
    memory.blur();
    expect(memory.getAttribute("aria-checked")).toBe("false");
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock).toHaveBeenLastCalledWith("/plugins", {
      method: "PUT",
      body: JSON.stringify({ id: "memory", enabled: true }),
    });
    await act(async () =>
      resolve({
        ...snapshot,
        plugins: snapshot.plugins.map((plugin) => ({
          ...plugin,
          enabled: true,
        })),
        pendingReloads: 1,
      }),
    );
    expect(memory.getAttribute("aria-checked")).toBe("true");
    expect(memory.disabled).toBe(false);
    expect(document.activeElement).toBe(memory);
    expect(container.querySelector('[role="status"]')).not.toBeNull();
  } finally {
    await close();
  }
});
it("keeps saved switches after a failure and supports retrying the same change", async () => {
  const { container, close } = await mount();
  try {
    apiMock.mockRejectedValueOnce(new Error("Fixture save failed"));
    const memory = container.querySelector(
      '[role="switch"]',
    ) as HTMLButtonElement;
    await act(async () => memory.click());
    expect(memory.getAttribute("aria-checked")).toBe("false");
    expect(memory.disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')!.textContent).toContain(
      "Fixture save failed",
    );
    apiMock.mockResolvedValueOnce({
      ...snapshot,
      plugins: snapshot.plugins.map((plugin) => ({ ...plugin, enabled: true })),
    });
    await act(async () => memory.click());
    expect(memory.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await close();
  }
});
it("allows retry after an initial load failure", async () => {
  apiMock.mockRejectedValueOnce(new Error("Offline fixture"));
  const { container, close } = await mount();
  try {
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(0);
    await act(async () =>
      (container.querySelector("button") as HTMLButtonElement).click(),
    );
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(2);
  } finally {
    await close();
  }
});

it.each([
  { status: "not-installed", installedVersion: null, label: "安装" },
  { status: "update-required", installedVersion: "0.3.0", label: "更新" },
  {
    status: "restore-required",
    installedVersion: "1.0.0",
    label: "恢复指定版本",
  },
  { status: "broken", installedVersion: null, label: "恢复指定版本" },
] as const)(
  "handles $status using the fixed install endpoint",
  async ({ status, installedVersion, label }) => {
    apiMock.mockResolvedValueOnce({
      ...snapshot,
      plugins: [{ ...snapshot.plugins[0]!, status, installedVersion }],
    });
    const { container, close } = await mount();
    try {
      const action = container.querySelector("button") as HTMLButtonElement;
      expect(action.textContent).toBe(label);
      expect(container.querySelector('[role="switch"]')).toBeNull();
      let done!: (value: IntegrationSnapshot) => void;
      apiMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            done = resolve;
          }),
      );
      await act(async () => {
        action.focus();
        action.click();
        action.click();
      });
      expect(action.disabled).toBe(true);
      action.blur();
      expect(apiMock).toHaveBeenCalledTimes(2);
      expect(apiMock).toHaveBeenLastCalledWith("/plugins/install", {
        method: "POST",
        body: JSON.stringify({ id: "memory" }),
      });
      await act(async () =>
        done({
          ...snapshot,
          plugins: [{ ...snapshot.plugins[0]!, enabled: true }],
        }),
      );
      expect(
        container
          .querySelector('[role="switch"]')!
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(document.activeElement).toBe(
        container.querySelector('[role="switch"]'),
      );
    } finally {
      await close();
    }
  },
);
it("shows plugin-sourced diagnostics in the Plugins panel", async () => {
  apiMock.mockResolvedValueOnce({
    ...snapshot,
    diagnostics: [
      { message: "web config invalid", source: "plugins" },
      { message: "description is required", source: "skills" },
    ],
  });
  const { container, close } = await mount();
  try {
    const texts = [...container.querySelectorAll('[role="alert"]')].map(
      (issue) => issue.textContent ?? "",
    );
    expect(texts.some((text) => text.includes("web config invalid"))).toBe(
      true,
    );
    expect(texts.some((text) => text.includes("description is required"))).toBe(
      false,
    );
  } finally {
    await close();
  }
});
it("retains an uninstalled state after a failed download and allows retry", async () => {
  apiMock.mockResolvedValueOnce({
    ...snapshot,
    plugins: [
      {
        ...snapshot.plugins[0]!,
        status: "not-installed",
        installedVersion: null,
      },
    ],
  });
  const { container, close } = await mount();
  try {
    apiMock.mockRejectedValueOnce(new Error("Fixture download failed"));
    await act(async () =>
      (container.querySelector("button") as HTMLButtonElement).click(),
    );
    expect(container.querySelector('[role="switch"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain(
      "Fixture download failed",
    );
    expect(
      (container.querySelector("article button") as HTMLButtonElement).disabled,
    ).toBe(false);
  } finally {
    await close();
  }
});
