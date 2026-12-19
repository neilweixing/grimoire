// @vitest-environment happy-dom
import React, { act, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessage,
} from "@assistant-ui/react";
import { piQueueItemId } from "@assistant-ui/react-pi";
import { I18nProvider } from "../../i18n/i18n";
import { ComposerQueue } from "./composer-send-controls";

function Fixture({
  steering,
  followUp,
}: {
  steering: string[];
  followUp: string[];
}) {
  const messages = useMemo<ThreadMessage[]>(() => [], []);
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: true,
    onNew: async () => {},
    queue: {
      items: followUp.map((text, index) => ({
        id: piQueueItemId("followUp", index),
        prompt: text,
        parts: [{ type: "text", text }],
      })),
      steerItems: steering.map((text, index) => ({
        id: piQueueItemId("steer", index),
        prompt: text,
        parts: [{ type: "text", text }],
      })),
      enqueue: () => {},
      steer: () => {},
      move: () => {},
      edit: () => {},
      remove: () => {},
    },
  });
  return (
    <I18nProvider>
      <AssistantRuntimeProvider runtime={runtime}>
        <ComposerQueue
          controls={{
            queue: { steering, followUp },
            clearQueue: async () => ({ steering: [], followUp: [] }),
            refresh: async () => {},
          }}
          actions={{
            notice: undefined,
            dismiss: () => {},
            run: async () => {},
          }}
        />
      </AssistantRuntimeProvider>
    </I18nProvider>
  );
}
it("renders the native steering and follow-up lanes exactly once when a queued message is promoted", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (steering: string[], followUp: string[]) =>
    act(async () =>
      root.render(<Fixture steering={steering} followUp={followUp} />),
    );
  try {
    await render([], ["Queued correction"]);
    expect(container.querySelectorAll("li")).toHaveLength(1);
    await render(["Queued correction"], []);
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelectorAll(".queue-mode")).toHaveLength(1);
    expect(
      container.querySelector("li")!.textContent?.match(/Queued correction/g),
    ).toHaveLength(1);
    await render(["Urgent"], ["Later"]);
    expect(container.querySelectorAll("li")).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
  }
});
