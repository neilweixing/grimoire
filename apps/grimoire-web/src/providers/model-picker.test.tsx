// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ModelPicker } from "./model-picker";
import { I18nProvider } from "../i18n/i18n";
import type { ProviderSettings } from "@grimoire/core";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const settings: ProviderSettings = {
  activeProviderId: "fixture",
  activeModel: "model-a",
  thinkingLevels: ["off", "high", "max"],
  providers: [
    {
      id: "fixture",
      name: "Fixture",
      kind: "openai-compatible",
      model: "model-a",
      models: ["model-a", "model-b"],
      hasApiKey: true,
    },
  ],
};
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
});
async function render(
  select = vi.fn(async () => {}),
  think = vi.fn(async (_level: string) => {}),
) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <I18nProvider>
        <ModelPicker
          settings={settings}
          thinkingLevel="off"
          onThinkingLevelChange={think}
          onSelectModel={select}
          pending={false}
        />
      </I18nProvider>,
    ),
  );
  const trigger = container.querySelector<HTMLButtonElement>("button")!;
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
  });
  return trigger;
}
it("allows selecting a model during execution", async () => {
  const select = vi.fn(async () => {});
  const trigger = await render(select);
  expect(trigger.disabled).toBe(false);
  expect(
    document
      .querySelector('[data-model-page="thinking"]')
      ?.getAttribute("aria-disabled"),
  ).not.toBe("true");
  const models = document.querySelector<HTMLElement>(
    '[data-model-page="models"]',
  )!;
  expect(models.getAttribute("aria-disabled")).not.toBe("true");
  await act(async () => models.click());
  const second = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((el) => el.textContent === "model-b")!;
  await act(async () => second.click());
  expect(select).toHaveBeenCalledWith("fixture", "model-b");
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
});
it("retains a failed running selection for retry without closing the menu", async () => {
  const select = vi.fn(async () => {
    throw new Error("Model unavailable");
  });
  await render(select);
  await act(async () =>
    document.querySelector<HTMLElement>('[data-model-page="models"]')!.click(),
  );
  const second = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((el) => el.textContent === "model-b")!;
  await act(async () => second.click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Model unavailable",
  );
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  expect(container.textContent).toContain("model-a");
});

it.each(["high", "max"])(
  "allows selecting %s thinking during execution",
  async (level) => {
    const think = vi.fn(async (_level: string) => {});
    const trigger = await render(undefined, think);
    await act(async () =>
      document
        .querySelector<HTMLElement>('[data-model-page="thinking"]')!
        .click(),
    );
    const option = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ].find((el) => el.textContent?.toLowerCase() === level)!;
    expect(option.getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => option.click());
    expect(think).toHaveBeenCalledWith(level);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  },
);
it("retains failed thinking selection for retry", async () => {
  const think = vi.fn(async () => {
    throw new Error("Thinking unavailable");
  });
  await render(undefined, think);
  await act(async () =>
    document
      .querySelector<HTMLElement>('[data-model-page="thinking"]')!
      .click(),
  );
  const option = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((el) => el.textContent === "High")!;
  await act(async () => option.click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Thinking unavailable",
  );
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
});

it("blocks duplicate changes while thinking selection is pending", async () => {
  let finish = () => {};
  const think = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  try {
    await render(undefined, think);
    await act(async () =>
      document
        .querySelector<HTMLElement>('[data-model-page="thinking"]')!
        .click(),
    );
    const option = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ].find((el) => el.textContent === "High")!;
    await act(async () => option.click());
    expect(think).toHaveBeenCalledTimes(1);
    expect(option.getAttribute("aria-disabled")).toBe("true");
    await act(async () => option.click());
    expect(think).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(document.querySelector('[role="menu"]')).toBeNull();
  } finally {
    await act(async () => finish());
  }
});

it.each([false, true])(
  "selects by id with duplicate labels: %s",
  async (duplicate) => {
    const select = vi.fn(async () => {});
    const provider = settings.providers[0]!;
    const named: ProviderSettings = {
      ...settings,
      providers: [
        {
          ...provider,
          modelNames: {
            "model-a": "Alpha display",
            "model-b": duplicate ? "Alpha display" : "Beta display",
          },
        },
      ],
    };
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root!.render(
        <I18nProvider>
          <ModelPicker
            settings={named}
            thinkingLevel="off"
            onThinkingLevelChange={vi.fn(async () => {})}
            onSelectModel={select}
            pending={false}
          />
        </I18nProvider>,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>("button")!;
    expect(trigger.textContent).toContain("Alpha display");
    if (duplicate) expect(trigger.textContent).toContain("model-a");
    else expect(trigger.textContent).not.toContain("model-a");
    expect(trigger.getAttribute("title")).toContain("Alpha display");
    if (!duplicate)
      expect(trigger.getAttribute("title")).not.toContain("model-a");
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    await act(async () =>
      document
        .querySelector<HTMLElement>('[data-model-page="models"]')!
        .click(),
    );
    const items = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ];
    expect(items.map((item) => item.textContent)).toEqual(
      duplicate
        ? ["model-a · Alpha display", "model-b · Alpha display"]
        : ["Alpha display", "Beta display"],
    );
    await act(async () => items[1]!.click());
    expect(select).toHaveBeenCalledWith("fixture", "model-b");
  },
);
