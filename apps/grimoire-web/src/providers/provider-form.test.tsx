// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProviderForm } from "./provider-form";
import { api } from "../shared/api/api";
import type { PublicProvider } from "@grimoire/core";

vi.mock("../shared/api/api", () => ({ api: vi.fn() }));
// Keep the selection callback contract while testing form state independently of popup layout.
vi.mock("../shared/ui/select", () => ({
  Select: ({
    label,
    options,
    onChange,
  }: {
    label: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <div role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let container: HTMLDivElement;
const onSave = vi.fn(async () => true);
const provider: PublicProvider = {
  id: "codex",
  name: "OpenAI Codex",
  kind: "native",
  nativeProvider: "openai-codex",
  model: "fixture-model",
  models: ["fixture-model"],
  hasApiKey: false,
  modelOverrides: { "fixture-model": { thinkingLevels: ["low"] } },
};
beforeEach(() => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/provider-auth"
      ? { authenticated: true }
      : {
          providers: [
            {
              id: "openai-codex",
              name: "OpenAI Codex",
              authType: "oauth",
              baseUrl: "https://chatgpt.com/backend-api",
              models: [
                {
                  id: "fixture-model",
                  name: "Fixture model",
                  thinkingLevels: ["low", "high"],
                },
              ],
            },
            {
              id: "openai",
              name: "OpenAI",
              baseUrl: "https://api.openai.com/v1",
              models: [],
            },
          ],
        },
  );
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.mocked(api).mockReset();
  onSave.mockClear();
});
const save = () =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent === "保存供应商",
  )!;
const select = async (group: string, label: string) =>
  act(async () => {
    [
      ...container.querySelectorAll<HTMLButtonElement>(
        `[role="group"][aria-label="${group}"] button`,
      ),
    ]
      .find((button) => button.textContent === label)!
      .click();
  });
async function render() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <ProviderForm
        provider={provider}
        pending={false}
        onSave={onSave}
        onCancel={() => {}}
      />,
    ),
  );
}
it("preserves authentication and model configuration when selecting the current Codex preset again", async () => {
  await render();
  expect(save().disabled).toBe(false);
  await select("提供商", "OpenAI Codex");
  expect(save().disabled).toBe(false);
  await act(async () => save().click());
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      model: provider.model,
      models: provider.models,
      modelOverrides: provider.modelOverrides,
    }),
  );
  expect(
    vi.mocked(api).mock.calls.filter(([path]) => path === "/provider-auth"),
  ).toHaveLength(1);
});
it("checks shared authentication again when switching back from a different provider", async () => {
  await render();
  await select("提供商", "OpenAI");
  expect(container.querySelector('input[type="password"]')).not.toBeNull();
  expect(save().disabled).toBe(true);
  await select("提供商", "OpenAI Codex");
  await select("添加模型", "Fixture model");
  expect(save().disabled).toBe(false);
  expect(
    vi.mocked(api).mock.calls.filter(([path]) => path === "/provider-auth"),
  ).toHaveLength(2);
});
