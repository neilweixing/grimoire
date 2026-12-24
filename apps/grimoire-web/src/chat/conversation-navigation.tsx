import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useAuiState } from "@assistant-ui/react";
import { conversationTurns } from "./conversation-turns";
import { useI18n } from "../i18n/i18n";

export function ConversationNavigation({
  viewport,
  reveal,
}: {
  reveal?: (id: string) => void;
  viewport: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useI18n();
  const messages = useAuiState((state) => state.thread.messages);
  const turns = useMemo(() => conversationTurns(messages), [messages]);
  const [activeId, setActiveId] = useState<string>();
  const [preview, setPreview] = useState<{ id: string; top: number }>();
  const rail = useRef<HTMLDivElement>(null);
  const ids = turns.map((turn) => turn.id).join("\n");
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const nodes = Array.from(
        element.querySelectorAll<HTMLElement>("[data-turn-id]"),
      );
      const edge =
        element.getBoundingClientRect().top + element.clientHeight * 0.25;
      let current = nodes[0]?.dataset.turnId;
      for (const node of nodes) {
        if (node.getBoundingClientRect().top <= edge)
          current = node.dataset.turnId;
        else break;
      }
      if (element.scrollHeight - element.clientHeight - element.scrollTop <= 4)
        current = nodes.at(-1)?.dataset.turnId;
      setActiveId(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    element.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    const content = element.querySelector(".messages");
    if (content) observer.observe(content);
    schedule();
    setPreview(undefined);
    return () => {
      element.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [viewport, ids]);
  useEffect(() => {
    const current = rail.current?.querySelector<HTMLElement>("[aria-current]");
    if (!current || !rail.current) return;
    if (current.offsetTop < rail.current.scrollTop)
      rail.current.scrollTop = current.offsetTop;
    else if (
      current.offsetTop + current.offsetHeight >
      rail.current.scrollTop + rail.current.clientHeight
    )
      rail.current.scrollTop =
        current.offsetTop + current.offsetHeight - rail.current.clientHeight;
  }, [activeId]);
  if (turns.length < 2) return null;
  const selected = turns.find((turn) => turn.id === preview?.id);
  const showPreview = (id: string, element: HTMLElement) => {
    const container = viewport.current?.parentElement;
    if (!container) return;
    const top =
      element.getBoundingClientRect().top -
      container.getBoundingClientRect().top;
    setPreview({
      id,
      top: Math.max(8, Math.min(top - 48, container.clientHeight - 160)),
    });
  };
  const jump = (id: string) => {
    reveal?.(id);
    const element = viewport.current;
    const target = element?.querySelector<HTMLElement>(
      `[data-turn-id="${CSS.escape(id)}"]`,
    );
    if (!element || !target) return;
    element.scrollTo({
      top: Math.max(
        0,
        element.scrollTop +
          target.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          16,
      ),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    setActiveId(id);
  };
  return (
    <>
      <nav
        className={
          "conversation-navigation absolute left-[12px] top-[50%] [transform:translateY(-50%)] z-[2] max-h-[70%] flex [&_button]:flex [&_button]:items-center [&_button]:justify-center [&_button]:w-[28px] [&_button]:h-[18px] [&_button]:[flex:1_1_18px] [&_button]:min-h-[8px] [&_button]:max-h-[18px] [&_button]:rounded-[6px] [&_button]:bg-transparent [&_button_>_span]:w-[4px] [&_button_>_span]:h-[4px] [&_button_>_span]:rounded-full [&_button_>_span]:bg-muted [&_button_>_span]:opacity-[0.45] [&_button_>_span]:[transition:width_150ms,_height_150ms,_opacity_150ms,_background-color_150ms] motion-reduce:[&_button_>_span]:[transition:none] [&_button:hover_>_span]:w-[6px] [&_button:hover_>_span]:h-[6px] [&_button:hover_>_span]:opacity-[1] [&_button:focus-visible_>_span]:w-[6px] [&_button:focus-visible_>_span]:h-[6px] [&_button:focus-visible_>_span]:opacity-[1] [&_button[aria-current]_>_span]:w-[6px] [&_button[aria-current]_>_span]:h-[6px] [&_button[aria-current]_>_span]:opacity-[1] [&_button[aria-current]_>_span]:bg-accent"
        }
        style={{ height: `min(70%, ${turns.length * 18 + 8}px)` }}
        aria-label={t("conversationNavigation")}
        onMouseLeave={() => setPreview(undefined)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setPreview(undefined);
        }}
      >
        <div
          className={
            "conversation-navigation-items flex flex-col flex-1 min-h-0 max-h-full overflow-y-auto pt-[4px] pr-0 pb-[4px] pl-0"
          }
          ref={rail}
        >
          {turns.map((turn, index) => (
            <button
              type="button"
              key={turn.id}
              aria-current={turn.id === activeId ? "step" : undefined}
              aria-label={`${t("jumpToTurn", { number: index + 1 })}: ${turn.query.slice(0, 120)}`}
              aria-describedby={
                preview?.id === turn.id
                  ? "conversation-turn-preview"
                  : undefined
              }
              onMouseEnter={(event) =>
                showPreview(turn.id, event.currentTarget)
              }
              onFocus={(event) => showPreview(turn.id, event.currentTarget)}
              onClick={() => jump(turn.id)}
              onKeyDown={(event) => {
                const buttons = Array.from(
                  rail.current?.querySelectorAll("button") ?? [],
                );
                const next =
                  event.key === "ArrowDown"
                    ? Math.min(index + 1, turns.length - 1)
                    : event.key === "ArrowUp"
                      ? Math.max(index - 1, 0)
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? turns.length - 1
                          : undefined;
                if (next !== undefined) {
                  event.preventDefault();
                  buttons[next]?.focus();
                }
                if (event.key === "Escape") setPreview(undefined);
              }}
            >
              <span aria-hidden="true" />
            </button>
          ))}
        </div>
      </nav>
      {selected && preview && (
        <div
          id="conversation-turn-preview"
          className={
            "conversation-turn-preview absolute left-[48px] z-[3] w-[360px] max-w-[calc(100%_-_60px)] pt-[12px] pr-[16px] pb-[12px] pl-[16px] [border:1px_solid_var(--border)] rounded-[12px] bg-surface [box-shadow:var(--menu-shadow)] pointer-events-none [&_strong]:[display:-webkit-box] [&_strong]:[-webkit-box-orient:vertical] [&_strong]:overflow-hidden [&_strong]:[overflow-wrap:anywhere] [&_strong]:whitespace-pre-wrap [&_strong]:[-webkit-line-clamp:2] [&_strong]:text-[14px] [&_strong]:leading-[20px] [&_strong]:font-medium [&_strong]:text-ink [&_p]:[display:-webkit-box] [&_p]:[-webkit-box-orient:vertical] [&_p]:overflow-hidden [&_p]:[overflow-wrap:anywhere] [&_p]:whitespace-pre-wrap [&_p]:[-webkit-line-clamp:3] [&_p]:mt-[8px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:text-muted"
          }
          role="tooltip"
          style={{ top: preview.top }}
        >
          <strong>
            {selected.query ||
              t("jumpToTurn").replace(
                "{number}",
                String(turns.indexOf(selected) + 1),
              )}
          </strong>
          {selected.answer && <p>{selected.answer}</p>}
        </div>
      )}
    </>
  );
}
