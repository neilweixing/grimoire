// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  connectionTestReason,
  formatLatency,
  ProviderForm,
} from "./provider-form";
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
it("defaults a model display name to its id and saves a custom name separately", async () => {
  await render();
  const nameInput = [...container.querySelectorAll<HTMLLabelElement>("label")]
    .find((label) => label.textContent?.startsWith("显示名称"))!
    .querySelector("input")!;
  expect(nameInput.value).toBe("fixture-model");
  const idInput = [...container.querySelectorAll<HTMLLabelElement>("label")]
    .find((label) => label.textContent?.startsWith("模型 ID"))!
    .querySelector<HTMLInputElement>("input")!;
  expect(idInput.readOnly).toBe(true);
  expect(idInput.value).toBe("fixture-model");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(nameInput, "Fixture One");
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => save().click());
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      model: "fixture-model",
      modelNames: { "fixture-model": "Fixture One" },
    }),
  );
});

it("tests a single configured model connection from its row", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/provider-auth"
      ? { authenticated: true }
      : path === "/providers/test"
        ? { ok: true, latencyMs: 420 }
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
            ],
          },
  );
  await render();
  const test = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="测试连接"]',
  )!;
  await act(async () => test.click());
  expect(vi.mocked(api)).toHaveBeenCalledWith(
    "/providers/test",
    expect.objectContaining({
      method: "POST",
      body: expect.stringContaining('"model":"fixture-model"'),
    }),
  );
  await vi.waitFor(() =>
    expect(container.textContent).toContain("连接成功 · 420 ms"),
  );
  expect(onSave).not.toHaveBeenCalled();
  vi.mocked(api).mockResolvedValue({ authenticated: false });
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((b) => b.textContent === "退出所有项目的登录")!
      .click(),
  );
  expect(test.disabled).toBe(true);
  expect(container.querySelector(".connection-test-result")).toBeNull();
});
it("drops an in-flight connection test result when the connection changes", async () => {
  let resolveTest = (_value: unknown) => {};
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/provider-auth") return { authenticated: true };
    if (path === "/providers/test")
      return new Promise((resolve) => {
        resolveTest = resolve;
      });
    return {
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
    };
  });
  await render();
  const test = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="测试连接"]',
  )!;
  await act(async () => test.click());
  const signal = vi.mocked(api).mock.calls.at(-1)?.[1]?.signal;
  expect(signal?.aborted).toBe(false);
  await select("提供商", "OpenAI");
  expect(signal?.aborted).toBe(true);
  await act(async () => resolveTest({ ok: true, latencyMs: 420 }));
  expect(container.textContent).not.toContain("连接成功");
});
it("disables testing custom providers until a base URL is provided", async () => {
  const custom: PublicProvider = {
    id: "custom",
    name: "Custom",
    kind: "openai-compatible",
    model: "custom-model",
    models: ["custom-model"],
    baseUrl: "",
    hasApiKey: true,
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <ProviderForm
        provider={custom}
        pending={false}
        onSave={onSave}
        onCancel={() => {}}
      />,
    ),
  );
  const test = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="测试连接"]',
  )!;
  expect(test.disabled).toBe(true);
});
it("disables testing Codex models while authentication is unavailable", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/provider-auth"
      ? { authenticated: false }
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
          ],
        },
  );
  await render();
  const test = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="测试连接"]',
  )!;
  expect(test.disabled).toBe(true);
});
it("removes the connection test result when a model is deleted and re-added", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/provider-auth"
      ? { authenticated: true }
      : path === "/providers/test"
        ? { ok: true, latencyMs: 420 }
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
            ],
          },
  );
  await render();
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('button[aria-label^="测试连接"]')!
      .click(),
  );
  await vi.waitFor(() =>
    expect(container.textContent).toContain("连接成功 · 420 ms"),
  );
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('button[aria-label^="移除模型"]')!
      .click(),
  );
  expect(container.textContent).not.toContain("连接成功");
  await select("添加模型", "Fixture model");
  expect(container.textContent).not.toContain("连接成功");
});
it("formats latency and classifies connection test failures", () => {
  expect(formatLatency(420)).toBe("420 ms");
  expect(formatLatency(1500)).toBe("1.5 s");
  expect(connectionTestReason("authentication")).toBe(
    "connectionTestAuthentication",
  );
  expect(connectionTestReason("rateLimited")).toBe("connectionTestRateLimited");
  expect(connectionTestReason("timeout")).toBe("connectionTestTimeout");
  expect(connectionTestReason("modelNotFound")).toBe(
    "connectionTestModelNotFound",
  );
  expect(connectionTestReason("requestFailed")).toBe(
    "connectionTestRequestFailed",
  );
  expect(connectionTestReason(undefined)).toBe("connectionTestRequestFailed");
});
