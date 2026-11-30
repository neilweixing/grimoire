// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachmentReference } from "@grimoire/core";
import { I18nProvider } from "../../i18n/i18n";
import { ComposerQueue } from "./composer-send-controls";

const composer = vi.hoisted(() => ({
  getState: vi.fn(),
  setText: vi.fn(),
  addAttachment: vi.fn(),
}));
vi.mock("@assistant-ui/react", () => ({
  useAui: () => ({ composer }),
  useAuiState: vi.fn(),
  ComposerPrimitive: { Queue: () => null },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  composer.getState.mockReturnValue({ text: "Unsent draft", attachments: [] });
  composer.addAttachment.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});
const render = (
  takeBack: () => Promise<{ steering: string[]; followUp: string[] }>,
  insertNow: () => Promise<import("@grimoire/core").QueueInsertResult>,
  disabled = false,
  followUp = ["Queued"],
) =>
  act(async () =>
    root.render(
      <I18nProvider>
        <ComposerQueue
          steering={[]}
          followUp={followUp}
          takeBack={takeBack}
          insertNow={insertNow}
          disabled={disabled}
        />
      </I18nProvider>,
    ),
  );
const buttons = () => [
  ...container.querySelectorAll<HTMLButtonElement>("button"),
];

it("requests server insertion without clearing the queue in the browser or changing the draft", async () => {
  const takeBack = vi.fn(async () => ({ steering: [], followUp: ["Queued"] }));
  const insertNow = vi.fn(async () => ({ status: "interrupted" as const }));
  await render(takeBack, insertNow);
  expect(buttons()[0]!.querySelector(".lucide-arrow-up")).not.toBeNull();
  expect(buttons()[1]!.querySelector(".lucide-square-pen")).not.toBeNull();
  await act(async () => buttons()[0]!.click());
  expect(insertNow).toHaveBeenCalledOnce();
  expect(takeBack).not.toHaveBeenCalled();
  expect(composer.setText).not.toHaveBeenCalled();
  expect(composer.addAttachment).not.toHaveBeenCalled();
});
it("restores server-recovered messages and attachments if insertion fails", async () => {
  const file = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "notes.txt",
    path: "/isolated/notes.txt",
    contentType: "text/plain",
    size: 4,
  };
  const takeBack = vi.fn(async () => ({ steering: [], followUp: [] }));
  const insertNow = vi.fn(async () => ({
    status: "failed" as const,
    recovered: {
      steering: [],
      followUp: [`Not sent\n\n${attachmentReference(file)}`],
    },
  }));
  await render(takeBack, insertNow);
  await act(async () => buttons()[0]!.click());
  expect(composer.setText).toHaveBeenCalledWith("Not sent\n\nUnsent draft");
  expect(composer.addAttachment).toHaveBeenCalledWith(
    expect.objectContaining({ id: file.id, name: file.name }),
  );
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
});
it("does not restore stale messages when the server queue was already consumed", async () => {
  const takeBack = vi.fn(async () => ({ steering: [], followUp: ["Stale"] }));
  const insertNow = vi.fn(async () => ({ status: "empty" as const }));
  await render(takeBack, insertNow);
  await act(async () => buttons()[0]!.click());
  expect(takeBack).not.toHaveBeenCalled();
  expect(composer.setText).not.toHaveBeenCalled();
});
it("disables both actions while insertion is pending and prevents duplicate requests", async () => {
  let release!: (value: import("@grimoire/core").QueueInsertResult) => void;
  const takeBack = vi.fn(async () => ({ steering: [], followUp: [] }));
  const insertNow = vi.fn(
    () =>
      new Promise<import("@grimoire/core").QueueInsertResult>((resolve) => {
        release = resolve;
      }),
  );
  await render(takeBack, insertNow);
  await act(async () => {
    buttons()[0]!.click();
    buttons()[0]!.click();
  });
  expect(buttons().every((button) => button.disabled)).toBe(true);
  expect(insertNow).toHaveBeenCalledOnce();
  await act(async () => release({ status: "interrupted" }));
});
it("keeps network failures retryable without restoring a speculative copy of the queue", async () => {
  const takeBack = vi.fn(async () => ({ steering: [], followUp: ["Queued"] }));
  const insertNow = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ status: "interrupted" });
  await render(takeBack, insertNow);
  await act(async () => buttons()[0]!.click());
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(composer.setText).not.toHaveBeenCalled();
  await act(async () => buttons()[0]!.click());
  expect(insertNow).toHaveBeenCalledTimes(2);
  expect(takeBack).not.toHaveBeenCalled();
});
it("keeps editing available when insertion is disabled", async () => {
  const takeBack = vi.fn(async () => ({ steering: [], followUp: ["Queued"] }));
  const insertNow = vi.fn(async () => ({ status: "empty" as const }));
  await render(takeBack, insertNow, true);
  expect(buttons()[0]!.disabled).toBe(true);
  expect(buttons()[1]!.disabled).toBe(false);
  await act(async () => buttons()[1]!.click());
  expect(composer.setText).toHaveBeenCalledWith("Queued\n\nUnsent draft");
  expect(insertNow).not.toHaveBeenCalled();
});
