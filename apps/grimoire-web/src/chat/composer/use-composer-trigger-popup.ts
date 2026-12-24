import { useEffect, useLayoutEffect, type RefObject } from "react";
import { unstable_useTriggerPopoverScopeContext } from "@assistant-ui/react";

export const triggerPopupClass =
  "fixed [inset:auto] z-[100] m-0 p-[5px] overflow-y-auto [-webkit-app-region:no-drag] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface text-text [box-shadow:var(--menu-shadow)] text-[14px] leading-[20px]";

export function useComposerTriggerPopup(
  input: RefObject<HTMLTextAreaElement | null>,
  popup: HTMLDivElement | null,
  aboveOnly = false,
) {
  const { open, close, highlightedItemId } =
    unstable_useTriggerPopoverScopeContext();
  useLayoutEffect(() => {
    if (!open || !popup) return;
    const pane = aboveOnly ? input.current?.closest(".thread") : undefined;
    const place = () => {
      const anchor = input.current?.getBoundingClientRect();
      if (!anchor) return;
      const bounds = pane?.getBoundingClientRect();
      const left = Math.max(0, bounds?.left ?? 0) + 12;
      const right =
        Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - 12;
      const width = Math.max(0, Math.min(360, right - left));
      const above = anchor.top - 20;
      const below = window.innerHeight - anchor.bottom - 20;
      const upwards = aboveOnly || above >= below;
      Object.assign(popup.style, {
        width: `${width}px`,
        maxHeight: `${Math.max(60, Math.min(320, upwards ? above : below))}px`,
        left: `${Math.max(left, Math.min(anchor.left, right - width))}px`,
        top: upwards ? "auto" : `${anchor.bottom + 8}px`,
        bottom: upwards ? `${window.innerHeight - anchor.top + 8}px` : "auto",
      });
    };
    popup.showPopover?.();
    place();
    const observer = new ResizeObserver(place);
    if (pane) observer.observe(pane);
    if (aboveOnly && input.current) observer.observe(input.current);
    const scroll = (event: Event) => {
      if (!popup.contains(event.target as Node)) place();
    };
    const dismiss = (event: PointerEvent | FocusEvent) => {
      if (
        event.target !== input.current &&
        !popup.contains(event.target as Node)
      )
        close();
    };
    window.addEventListener("resize", place);
    document.addEventListener("scroll", scroll, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      if (popup.isConnected && popup.matches(":popover-open"))
        popup.hidePopover?.();
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", scroll, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, input, popup, close, aboveOnly]);
  useEffect(() => {
    if (open && highlightedItemId)
      document
        .getElementById(highlightedItemId)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, highlightedItemId]);
}
