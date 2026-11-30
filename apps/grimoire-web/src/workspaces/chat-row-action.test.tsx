// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/i18n";
import { ChatRowAction } from "./chat-row-action";

it("tracks run completion and preserves the delete action in its shared slot", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const onDelete = vi.fn();
  const render = (running: boolean) =>
    act(async () =>
      root.render(
        <I18nProvider>
          <ChatRowAction
            running={running}
            title="A long task title"
            onDelete={onDelete}
          />
        </I18nProvider>,
      ),
    );
  try {
    await render(true);
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    const button = container.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toContain("A long task title");
    await act(async () => button.click());
    expect(onDelete).toHaveBeenCalledOnce();
    await render(false);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector("button")).toBe(button);
  } finally {
    await act(async () => root.unmount());
  }
});
