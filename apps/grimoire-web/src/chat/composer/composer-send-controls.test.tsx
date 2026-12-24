// @vitest-environment happy-dom
import { act, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useExternalStoreRuntime,
  type ThreadMessage,
} from "@assistant-ui/react";
import { I18nProvider } from "../../i18n/i18n";
import { ComposerSendControls } from "./composer-send-controls";

it("switches one composer action between cancel and send without losing the draft", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const cancel = vi.fn(async () => {});
  const stopCompaction = vi.fn();
  const enqueue = vi.fn();
  let runtime!: ReturnType<typeof useExternalStoreRuntime>;
  function Fixture({
    running,
    disabled,
    compacting,
  }: {
    running: boolean;
    disabled: boolean;
    compacting: boolean;
  }) {
    const messages = useMemo<ThreadMessage[]>(() => [], []);
    runtime = useExternalStoreRuntime({
      messages,
      isRunning: running,
      onNew: async () => {},
      onCancel: cancel,
      queue: {
        items: [],
        steerItems: [],
        enqueue,
        steer: () => {},
        move: () => {},
        edit: () => {},
        remove: () => {},
      },
    });
    return (
      <I18nProvider>
        <AssistantRuntimeProvider runtime={runtime}>
          <ComposerPrimitive.Root
            onSubmit={(event) => {
              event.preventDefault();
              if (!disabled && runtime.thread.composer.getState().canSend)
                runtime.thread.composer.send({ steer: false });
            }}
          >
            <ComposerSendControls
              disabled={disabled}
              stopCompaction={compacting ? { run: stopCompaction } : undefined}
            />
          </ComposerPrimitive.Root>
        </AssistantRuntimeProvider>
      </I18nProvider>
    );
  }
  const render = (running = true, disabled = false, compacting = false) =>
    act(async () =>
      root.render(
        <Fixture
          running={running}
          disabled={disabled}
          compacting={compacting}
        />,
      ),
    );
  const button = () => container.querySelector<HTMLButtonElement>("button")!;
  try {
    await render();
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(button().querySelector(".lucide-square")).not.toBeNull();
    await act(async () => button().click());
    expect(cancel).toHaveBeenCalledOnce();
    await act(async () => runtime.thread.composer.setText("Correction"));
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(button().querySelector(".lucide-arrow-up")).not.toBeNull();
    await render(true, true);
    expect(button().disabled).toBe(true);
    expect(runtime.thread.composer.getState().text).toBe("Correction");
    await render(false, true, true);
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(button().querySelector(".lucide-square")).not.toBeNull();
    expect(button().disabled).toBe(false);
    await act(async () => button().click());
    expect(stopCompaction).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(runtime.thread.composer.getState().text).toBe("Correction");
    await act(async () => {
      runtime.thread.composer.setText("");
      await runtime.thread.composer.addAttachment({
        type: "file",
        name: "draft.txt",
        content: [{ type: "text", text: "draft body" }],
      });
    });
    expect(button().querySelector(".lucide-square")).not.toBeNull();
    await act(async () => button().click());
    expect(stopCompaction).toHaveBeenCalledTimes(2);
    const [attachment] = runtime.thread.composer.getState().attachments;
    expect(attachment?.name).toBe("draft.txt");
    await act(async () => {
      await runtime.thread.composer.getAttachmentByIndex(0).remove();
      runtime.thread.composer.setText("Correction");
    });
    await render();
    await act(async () => button().click());
    expect(enqueue).toHaveBeenCalledOnce();
    expect(runtime.thread.composer.getState().text).toBe("");
    expect(button().querySelector(".lucide-square")).not.toBeNull();
    await act(async () => runtime.thread.composer.setText("  "));
    expect(button().querySelector(".lucide-square")).not.toBeNull();
    await render(false);
    expect(button().querySelector(".lucide-arrow-up")).not.toBeNull();
    expect(button().disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
