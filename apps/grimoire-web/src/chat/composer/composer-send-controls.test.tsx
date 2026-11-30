// @vitest-environment happy-dom
import React, { act, useMemo } from "react";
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
  const enqueue = vi.fn();
  let runtime!: ReturnType<typeof useExternalStoreRuntime>;
  function Fixture({
    running,
    disabled,
  }: {
    running: boolean;
    disabled: boolean;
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
            <ComposerSendControls disabled={disabled} />
          </ComposerPrimitive.Root>
        </AssistantRuntimeProvider>
      </I18nProvider>
    );
  }
  const render = (running = true, disabled = false) =>
    act(async () =>
      root.render(<Fixture running={running} disabled={disabled} />),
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
