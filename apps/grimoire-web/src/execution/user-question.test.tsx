// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import { ApprovalRequests } from "./execution-controls";
import { I18nProvider } from "../i18n/i18n";

vi.mock("@assistant-ui/react-pi", () => ({ usePiRuntimeExtras: vi.fn() }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let container: HTMLDivElement;
const respond = vi.fn();
async function render(options?: string[] | null, requestId = "request") {
  vi.mocked(usePiRuntimeExtras).mockReturnValue({
    allHostUiRequests: [
      {
        id: requestId,
        kind: "input",
        title: "Choose scope",
        toolCallId: "ask",
      },
    ],
    respondToHostUiRequest: respond,
    state: {
      messages: [
        {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              id: "ask",
              name: "ask_user",
              arguments: {
                question: "Choose scope",
                ...(options !== undefined ? { options } : {}),
              },
            },
          ],
        },
      ],
    },
  } as unknown as ReturnType<typeof usePiRuntimeExtras>);
  if (!root) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () =>
    root!.render(
      <I18nProvider>
        <ApprovalRequests />
      </I18nProvider>,
    ),
  );
}
const button = (text: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find((item) =>
    item.textContent?.endsWith(text),
  )!;
const submit = () =>
  act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
async function type(value: string) {
  await act(async () => {
    const field = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  respond.mockReset();
});

it("connects native input requests to question options and submits the selection with optional details", async () => {
  respond.mockResolvedValue(undefined);
  await render(["Small change", "Full refactor"]);
  expect(container.textContent).toContain("Choose scope");
  expect(button("继续").disabled).toBe(true);
  await act(async () => button("Small change").click());
  expect(button("Small change").getAttribute("aria-pressed")).toBe("true");
  await type("Keep the API");
  await submit();
  expect(respond).toHaveBeenCalledWith({
    requestId: "request",
    value: "Small change\n\nKeep the API",
  });
  await render(undefined, "next-question");
  expect(container.querySelector("textarea")!.value).toBe("");
  expect(button("继续").disabled).toBe(true);
});

it("accepts a free answer without choosing an option and rejects whitespace-only submissions", async () => {
  respond.mockResolvedValue(undefined);
  await render(["src", "tests"]);
  await type(" \n ");
  await submit();
  expect(respond).not.toHaveBeenCalled();
  await type("Another folder\nwith details");
  await submit();
  expect(respond).toHaveBeenCalledWith({
    requestId: "request",
    value: "Another folder\nwith details",
  });
});

it("renders strict-model null options as a free-text question", async () => {
  respond.mockResolvedValue(undefined);
  await render(null);
  expect(container.querySelector("form")).not.toBeNull();
  expect(container.querySelector('[role="group"]')).toBeNull();
  await type(" \n ");
  await submit();
  expect(respond).not.toHaveBeenCalled();
  await type("Use the current folder");
  await submit();
  expect(respond).toHaveBeenCalledWith({
    requestId: "request",
    value: "Use the current folder",
  });
});

it("locks duplicate responses while pending and preserves the draft on failure for retry or dismissal", async () => {
  let reject!: (error: Error) => void;
  respond.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, fail) => {
        reject = fail;
      }),
  );
  await render();
  await type("My answer");
  await submit();
  expect(container.querySelector("textarea")!.disabled).toBe(true);
  expect(button("取消").disabled).toBe(true);
  await submit();
  expect(respond).toHaveBeenCalledOnce();
  await act(async () => reject(new Error("Connection failed")));
  expect(container.querySelector('[role="alert"]')!.textContent).toBe(
    "Connection failed",
  );
  expect(container.querySelector("textarea")!.value).toBe("My answer");
  respond.mockResolvedValue(undefined);
  await submit();
  expect(respond).toHaveBeenLastCalledWith({
    requestId: "request",
    value: "My answer",
  });
  await act(async () => button("取消").click());
  expect(respond).toHaveBeenLastCalledWith({
    requestId: "request",
    dismissed: true,
  });
});
