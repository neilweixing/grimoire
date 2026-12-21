import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { useI18n } from "../i18n/i18n";

export type CollapsibleSidebarHandle = {
  dismissPreview: () => void;
};

export function CollapsibleSidebar({
  ref,
  expanded,
  onExpandedChange,
  children,
}: {
  ref?: Ref<CollapsibleSidebarHandle>;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const edge = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const opening = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const suppressFocus = useRef(false);
  const suppressPointer = useRef(false);
  const pointerPosition = useRef({ x: -1, y: -1 });
  const focusFirstOnOpen = useRef(false);
  const [peek, setPeek] = useState(false);
  const clearTimers = () => {
    clearTimeout(opening.current);
    clearTimeout(closing.current);
    opening.current = closing.current = undefined;
  };
  const show = () => {
    clearTimers();
    setPeek(true);
  };
  const hide = () => {
    clearTimers();
    focusFirstOnOpen.current = false;
    setPeek(false);
  };
  useImperativeHandle(ref, () => ({ dismissPreview: hide }));
  const hasPopup = () =>
    Boolean(
      document.querySelector(
        'dialog[open], [role="menu"]:not([data-state="closed"])',
      ),
    );
  const leave = () => {
    clearTimeout(opening.current);
    opening.current = undefined;
    if (expanded || closing.current || hasPopup()) return;
    closing.current = setTimeout(() => {
      closing.current = undefined;
      if (!hasPopup()) setPeek(false);
    }, 300);
  };

  useEffect(() => {
    if (expanded) hide();
  }, [expanded]);
  useEffect(() => () => clearTimers(), []);

  useLayoutEffect(() => {
    if (expanded || !peek || !sidebar.current) return;
    const element = sidebar.current;
    const place = () => {
      element.style.left = "0px";
      element.style.top = "0px";
      element.style.height = `${window.innerHeight}px`;
    };
    place();
    element.showPopover();
    if (focusFirstOnOpen.current) {
      element
        .querySelector<HTMLButtonElement>("button")
        ?.focus({ preventScroll: true });
      focusFirstOnOpen.current = false;
    }
    window.addEventListener("resize", place);
    return () => {
      if (element.matches(":popover-open")) element.hidePopover();
      for (const name of ["left", "top", "height"])
        element.style.removeProperty(name);
      window.removeEventListener("resize", place);
    };
  }, [expanded, peek]);

  useEffect(() => {
    if (expanded || !peek) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Node &&
      (sidebar.current?.contains(target) || edge.current?.contains(target));
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointerPosition.current = { x: event.clientX, y: event.clientY };
      const box = sidebar.current?.getBoundingClientRect();
      if (!box) return;
      if (
        event.clientX >= 0 &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      )
        clearTimers();
      else leave();
    };
    const outside = (event: PointerEvent) => {
      if (
        !inside(event.target) &&
        !(
          event.target instanceof Element &&
          event.target.closest('dialog, [role="menu"]')
        )
      )
        hide();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || hasPopup())
        return;
      event.preventDefault();
      const edgeBox = edge.current?.getBoundingClientRect();
      const point = pointerPosition.current;
      suppressPointer.current = Boolean(
        edgeBox &&
        point.x >= edgeBox.left &&
        point.x <= edgeBox.right &&
        point.y >= edgeBox.top &&
        point.y <= edgeBox.bottom,
      );
      if (sidebar.current?.contains(document.activeElement)) {
        suppressFocus.current = true;
        edge.current?.focus({ preventScroll: true });
      }
      hide();
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [expanded, peek]);

  return (
    <>
      {!expanded && (
        <button
          ref={edge}
          type="button"
          aria-label={t("expandSidebar")}
          aria-controls={id}
          aria-expanded={peek}
          className="sidebar-edge fixed top-0 bottom-0 left-0 z-[40] w-[8px] border-0 bg-transparent p-0 outline-none focus-visible:bg-accent-soft [-webkit-app-region:no-drag] [html[data-desktop=macos]_&]:top-[48px]"
          onPointerEnter={(event) => {
            pointerPosition.current = { x: event.clientX, y: event.clientY };
            if (event.pointerType === "touch" || suppressPointer.current)
              return;
            clearTimers();
            opening.current = setTimeout(show, 150);
          }}
          onPointerLeave={() => {
            suppressPointer.current = false;
            leave();
          }}
          onFocus={() => {
            if (suppressFocus.current) suppressFocus.current = false;
            else show();
          }}
          onBlur={(event) => {
            if (!sidebar.current?.contains(event.relatedTarget as Node | null))
              leave();
          }}
          onClick={() => onExpandedChange(true)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowDown") {
              event.preventDefault();
              if (peek)
                sidebar.current
                  ?.querySelector<HTMLButtonElement>("button")
                  ?.focus({ preventScroll: true });
              else {
                focusFirstOnOpen.current = true;
                show();
              }
            }
          }}
        />
      )}
      <aside
        ref={sidebar}
        id={id}
        popover={expanded ? undefined : "manual"}
        hidden={!expanded && !peek}
        data-floating={!expanded ? "true" : undefined}
        data-state={expanded || peek ? "open" : "closed"}
        aria-label={t("sidebarActions")}
        className={`sidebar flex flex-col shrink-0 min-h-0 w-[264px] max-w-[100vw] pt-[29px] pr-[18px] pb-[15px] pl-[18px] bg-sidebar [html[data-desktop=macos]_&]:pt-[52px] [@media_(max-width:_1000px)]:w-[228px] [@media_(max-width:_1000px)]:pl-[13px] [@media_(max-width:_1000px)]:pr-[13px] [@media_(max-width:_759px)]:w-[250px] ${expanded ? "relative [@media_(max-width:_759px)]:fixed [@media_(max-width:_759px)]:left-0 [@media_(max-width:_759px)]:top-0 [@media_(max-width:_759px)]:bottom-0 [@media_(max-width:_759px)]:z-[10] [@media_(max-width:_759px)]:[box-shadow:10px_0_40px_var(--theme-shadow,_#372f2810)]" : "fixed inset-auto m-0 box-border border-0 rounded-none shadow-none [&:popover-open]:flex [&[hidden]]:hidden [&::backdrop]:bg-transparent"}`}
        onPointerEnter={clearTimers}
        onPointerLeave={leave}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            leave();
        }}
      >
        {children}
      </aside>
    </>
  );
}
