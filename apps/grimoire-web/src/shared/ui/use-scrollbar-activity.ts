import { useEffect } from "react";

export function useScrollbarActivity() {
  useEffect(() => {
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const onScroll = (event: Event) => {
      const target =
        event.target === document ? document.scrollingElement : event.target;
      if (!(target instanceof Element)) return;
      clearTimeout(timers.get(target));
      target.setAttribute("data-scroll-active", "");
      timers.set(
        target,
        setTimeout(() => {
          target.removeAttribute("data-scroll-active");
          timers.delete(target);
        }, 1000),
      );
    };
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      for (const [target, timer] of timers) {
        clearTimeout(timer);
        target.removeAttribute("data-scroll-active");
      }
    };
  }, []);
}
