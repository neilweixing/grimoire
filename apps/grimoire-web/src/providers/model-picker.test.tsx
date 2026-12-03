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
  thinkingLevels: ["off", "high"],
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
async function render(select = vi.fn(async () => {})) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <I18nProvider>
        <ModelPicker
          settings={settings}
          thinkingLevel="off"
          onThinkingLevelChange={() => {}}
          onSelectModel={select}
          onConfigureModel={() => {}}
          pending={false}
          running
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
it("allows selecting a model during execution while keeping thinking changes disabled", async () => {
  const select = vi.fn(async () => {});
  const trigger = await render(select);
  expect(trigger.disabled).toBe(false);
  expect(
    document
      .querySelector('[data-model-page="thinking"]')
      ?.getAttribute("aria-disabled"),
  ).toBe("true");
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
