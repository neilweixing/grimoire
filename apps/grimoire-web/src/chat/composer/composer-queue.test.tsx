// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachmentReference } from "@grimoire/core";
import { I18nProvider } from "../../i18n/i18n";
import type { AssistantRuntime } from "@assistant-ui/react";
import { useQueueActions } from "../use-queue-actions";
import { workspaceApi } from "../../workspaces/api";
vi.mock("../../workspaces/api", () => ({ workspaceApi: vi.fn() }));
import { ComposerQueue } from "./composer-send-controls";

const composer = vi.hoisted(() => ({
  getState: vi.fn(),
  subscribe: vi.fn(),
  setText: vi.fn(),
  addAttachment: vi.fn(),
}));
vi.mock("@assistant-ui/react", () => ({
  ComposerPrimitive: { Queue: () => null },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.mocked(workspaceApi).mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  composer.getState.mockReturnValue({
    text: "Unsent draft",
    attachments: [],
    queue: [],
  });
  composer.addAttachment.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});
const refresh = vi.fn(async () => {});
const runtimeRef = {
  current: {
    threads: {
      getState: () => ({ mainThreadId: "id", threadIds: ["id"] }),
      getById: () => ({ composer }),
    },
  } as unknown as AssistantRuntime,
};
function Fixture({
  takeBack,
  disabled,
  followUp,
}: {
  takeBack: () => Promise<{ steering: string[]; followUp: string[] }>;
  disabled: boolean;
  followUp: string[];
}) {
  const { queueActions } = useQueueActions("workspace", runtimeRef, "id", "id");
  return (
    <I18nProvider>
      <ComposerQueue
        actions={queueActions}
        controls={{
          queue: { steering: [], followUp },
          clearQueue: takeBack,
          refresh,
        }}
        disabled={disabled}
      />
    </I18nProvider>
  );
}
const render = (
  takeBack: () => Promise<{ steering: string[]; followUp: string[] }>,
  insertNow: () => Promise<import("@grimoire/core").QueueInsertResult>,
  disabled = false,
  followUp = ["Queued"],
) => {
  vi.mocked(workspaceApi).mockImplementation(insertNow);
  return act(async () =>
    root.render(
      <Fixture takeBack={takeBack} disabled={disabled} followUp={followUp} />,
    ),
  );
};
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
it.each([true, false])(
  "handles recovered text when attachment restoration succeeds: %s",
  async (success) => {
    if (!success)
      composer.addAttachment.mockRejectedValueOnce(new Error("Unavailable"));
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
    await render(takeBack, insertNow, false, []);
    expect(
      container.querySelector(success ? '[role="status"]' : '[role="alert"]'),
    ).not.toBeNull();
    await act(async () => buttons()[0]!.click());
    expect(container.querySelector(".composer-queue")).toBeNull();
    expect(composer.setText).toHaveBeenCalledOnce();
  },
);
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
  expect(container.querySelector('[role="alert"]')).toBeNull();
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

it("does not refresh away local messages on a failed take-back and clears the warning on retry", async () => {
  const takeBack = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ steering: [], followUp: ["Queued"] });
  await render(takeBack, vi.fn());
  await act(async () => buttons()[1]!.click());
  expect(refresh).not.toHaveBeenCalled();
  expect(composer.setText).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => buttons()[1]!.click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(composer.setText).toHaveBeenCalledWith("Queued\n\nUnsent draft");
});

it("clears an uncertain insert after taking back the remaining queue", async () => {
  const takeBack = vi.fn(async () => ({ steering: [], followUp: ["B"] }));
  const insert = vi.fn().mockRejectedValue(new Error("Offline"));
  await render(takeBack, insert, false, ["A", "B"]);
  await act(async () => buttons()[0]!.click());
  await render(takeBack, insert, false, ["B"]);
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => buttons()[1]!.click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(composer.setText).toHaveBeenCalledWith("B\n\nUnsent draft");
});

it("keeps a restoration error when the queue has disappeared", async () => {
  const takeBack = vi.fn(async () => ({
    steering: [],
    followUp: ["Queued"],
  }));
  const insertNow = vi.fn(async () => ({ status: "queued" as const }));
  composer.setText.mockImplementationOnce(() => {
    throw new Error("Unavailable");
  });
  await render(takeBack, insertNow);
  await act(async () => buttons()[1]!.click());
  await act(async () => buttons()[0]!.click());
  await render(takeBack, insertNow, false, []);
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
});

it("shows a new insertion error over an earlier draft recovery error", async () => {
  const takeBack = async () => ({ steering: [], followUp: ["First"] });
  const insert = vi.fn().mockRejectedValue(new Error("Offline"));
  composer.setText.mockImplementationOnce(() => {
    throw new Error("Unavailable");
  });
  await render(takeBack, insert, false, ["First"]);
  await act(async () => buttons()[1]!.click());
  const alert = () => container.querySelector('[role="alert"]')?.textContent;
  expect(alert()).toMatch(/草稿未能完整恢复|Could not restore the full draft/);

  await render(takeBack, insert, false, ["Next"]);
  await act(async () => buttons()[0]!.click());
  expect(alert()).toMatch(/无法确认消息是否已发送|Could not confirm delivery/);
});

it("allows dismissing an explicit failure without recovered messages", async () => {
  const takeBack = vi.fn();
  const insertNow = vi.fn(async () => ({ status: "failed" as const }));
  await render(takeBack, insertNow);
  await act(async () => buttons()[0]!.click());
  await render(takeBack, insertNow, false, []);
  const close = container.querySelector<HTMLButtonElement>(
    '[role="alert"] button',
  );
  expect(close).not.toBeNull();
  await act(async () => close!.click());
  expect(container.querySelector(".composer-queue")).toBeNull();
});
