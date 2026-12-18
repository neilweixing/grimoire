// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useChatHistory } from "./use-chat-history";

it("pages by user turns, supports direct jumps and resets on a thread change", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const element = document.createElement("div");
  const viewport = { current: element };
  const root = createRoot(element);
  const messages = Array.from({ length: 24 }, (_, index) => ({
    id: String(index),
    role: index % 2 ? "assistant" : "user",
  }));
  let history!: ReturnType<typeof useChatHistory>;
  function Test({ id }: { id: string }) {
    history = useChatHistory(viewport, id, messages);
    return (
      <div>
        {messages.slice(history.start).map((m) => (
          <span key={m.id}>{m.id}</span>
        ))}
      </div>
    );
  }
  try {
    await act(async () => root.render(<Test id="a" />));
    expect(history.start).toBe(14);
    await act(async () => {
      element.dispatchEvent(new WheelEvent("wheel", { deltaY: -10 }));
    });
    expect(history.start).toBe(4);
    await act(async () => {
      element.scrollTop = 300;
      element.dispatchEvent(new Event("scroll"));
      element.scrollTop = 20;
      element.dispatchEvent(new Event("scroll"));
    });
    expect(element.querySelector("span")?.textContent).toBe("0");
    expect(element.querySelectorAll("span")).toHaveLength(24);
    expect(history.start).toBe(0);
    await act(async () => root.render(<Test id="b" />));
    expect(history.start).toBe(14);
    await act(async () => history.reveal("2"));
    expect(history.start).toBe(2);
  } finally {
    await act(async () => root.unmount());
  }
});
