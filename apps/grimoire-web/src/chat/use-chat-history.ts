import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

const pageSize = 5;

export function useChatHistory(
  viewport: RefObject<HTMLDivElement | null>,
  threadId: string,
  messages: readonly { id: string; role: string }[],
) {
  const turns = messages.flatMap((message, index) =>
    message.role === "user" ? [index] : [],
  );
  const [page, setPage] = useState({ threadId, first: -1 });
  const latest = Math.max(0, turns.length - pageSize);
  const first =
    page.threadId === threadId && page.first >= 0
      ? Math.min(page.first, latest)
      : latest;
  const anchor = useRef<{ node: HTMLElement; top: number } | null>(null);
  const loadEarlier = () => {
    if (!first) return;
    const node = viewport.current?.querySelector<HTMLElement>("[data-turn-id]");
    if (node) anchor.current = { node, top: node.getBoundingClientRect().top };
    setPage({ threadId, first: Math.max(0, first - pageSize) });
  };

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    if (page.threadId !== threadId) setPage({ threadId, first: -1 });
    const saved = anchor.current;
    anchor.current = null;
    if (saved?.node.isConnected && element.contains(saved.node)) {
      element.scrollTop += saved.node.getBoundingClientRect().top - saved.top;
    }
    if (!first) return;
    let previous = element.scrollTop;
    const scroll = () => {
      const top = element.scrollTop;
      if (top < previous && top <= 80) loadEarlier();
      previous = top;
    };
    const wheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && element.scrollTop <= 0) loadEarlier();
    };
    element.addEventListener("scroll", scroll);
    element.addEventListener("wheel", wheel, { passive: true });
    return () => {
      element.removeEventListener("scroll", scroll);
      element.removeEventListener("wheel", wheel);
    };
  }, [viewport, threadId, first, page]);

  const reveal = (id: string) => {
    const index = turns.findIndex((index) => messages[index]?.id === id);
    if (index >= 0 && index < first)
      flushSync(() => setPage({ threadId, first: index }));
  };
  return { start: first ? turns[first]! : 0, loadEarlier, reveal };
}
