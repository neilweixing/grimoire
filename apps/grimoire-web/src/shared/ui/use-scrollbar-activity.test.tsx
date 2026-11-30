// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useScrollbarActivity } from "./use-scrollbar-activity";

it("hides each scrollbar after inactivity, resets on scroll, and cleans up on unmount", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Fixture() {
    useScrollbarActivity();
    return (
      <div>
        <section />
        <aside />
      </div>
    );
  }
  try {
    await act(async () => root.render(<Fixture />));
    const first = container.querySelector("section")!;
    const second = container.querySelector("aside")!;
    expect(first.hasAttribute("data-scroll-active")).toBe(false);
    first.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(600);
    second.dispatchEvent(new Event("scroll"));
    first.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(600);
    expect(first.hasAttribute("data-scroll-active")).toBe(true);
    expect(second.hasAttribute("data-scroll-active")).toBe(true);
    first.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(400);
    expect(second.hasAttribute("data-scroll-active")).toBe(false);
    expect(first.hasAttribute("data-scroll-active")).toBe(true);
    vi.advanceTimersByTime(600);
    expect(first.hasAttribute("data-scroll-active")).toBe(false);
    first.dispatchEvent(new Event("scroll"));
    await act(async () => root.unmount());
    expect(first.hasAttribute("data-scroll-active")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    container.dispatchEvent(new Event("scroll"));
    expect(container.hasAttribute("data-scroll-active")).toBe(false);
  } finally {
    container.remove();
    vi.useRealTimers();
  }
});
