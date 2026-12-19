import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FileDiff, FileText } from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { menuItemClassName, menuSurfaceClassName } from "../shared/ui/menu";
import type { ChangesSummary } from "./browser-drawer";

export function OverviewPanel({
  workspaceName,
  isRunning,
  changesSummary,
  onOpen,
  onReview,
}: {
  workspaceName?: string;
  isRunning: boolean;
  changesSummary?: ChangesSummary;
  onOpen?: () => void;
  onReview: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const focusOnOpen = useRef(false);
  const wasRunning = useRef(false);
  const [open, setOpen] = useState(false);
  const refresh = useEffectEvent(() => onOpen?.());

  useEffect(() => {
    if (isRunning && !wasRunning.current) setOpen(true);
    wasRunning.current = isRunning;
  }, [isRunning]);
  useEffect(() => {
    if (open) refresh();
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !panel.current || !trigger.current) return;
    const element = panel.current;
    const place = () => {
      const anchor = trigger.current!;
      const top = Math.min(
        anchor.closest("header")!.getBoundingClientRect().bottom,
        window.innerHeight,
      );
      element.style.top = `${top}px`;
      element.style.maxHeight = `${window.innerHeight - top}px`;
    };
    place();
    element.showPopover();
    if (focusOnOpen.current) {
      review.current?.focus({ preventScroll: true });
      focusOnOpen.current = false;
    }
    window.addEventListener("resize", place);
    return () => {
      if (element.isConnected) element.hidePopover();
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Let a later dialog or menu handle its own Escape first.
      if (
        document.querySelector('dialog[open], [role="menu"][data-state="open"]')
      )
        return;
      event.preventDefault();
      setOpen(false);
      if (root.current?.contains(document.activeElement))
        trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      ref={root}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (open) review.current?.focus({ preventScroll: true });
          else {
            focusOnOpen.current = true;
            setOpen(true);
          }
        }
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        )
          setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="overview-toggle icon-button inline-flex items-center justify-center shrink-0 w-[32px] h-[32px] rounded-[8px] bg-transparent text-text hover:bg-sidebar hover:text-ink aria-expanded:bg-accent-soft aria-expanded:text-accent"
        aria-label={t("workspaceOverview")}
        title={t("workspaceOverview")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(event) => {
          focusOnOpen.current = !open && event.detail === 0;
          setOpen(!open);
        }}
      >
        <FileText size={17} />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          popover="manual"
          role="dialog"
          aria-label={t("workspaceOverview")}
          data-state="open"
          className={`overview-menu fixed inset-auto right-0 m-0 box-border w-[252px] max-w-[100vw] rounded-r-none [&:popover-open]:flex flex-col [&::backdrop]:bg-transparent ${menuSurfaceClassName}`}
        >
          {workspaceName && (
            <div className="shrink-0 px-[10px] py-[6px]">
              <span
                className="block truncate text-[13px] leading-[20px] font-medium text-ink"
                title={workspaceName}
              >
                {workspaceName}
              </span>
            </div>
          )}
          <div className="shrink-0 px-[10px] py-[6px] text-[12px] leading-[18px] font-medium text-muted">
            {t("workspaceOverview")}
          </div>
          <button
            ref={review}
            type="button"
            className={`overview-review-item gap-[8px] hover:bg-accent-soft ${menuItemClassName}`}
            onClick={() => {
              setOpen(false);
              trigger.current?.focus({ preventScroll: true });
              onReview();
            }}
          >
            <FileDiff size={16} className="text-muted" />
            <span className="text-[13px] leading-[20px] text-ink">
              {t("changesReview")}
            </span>
            {changesSummary && changesSummary.files > 0 ? (
              <span className="ml-auto inline-flex items-center gap-[6px] font-mono text-[12px] leading-[18px]">
                {changesSummary.additions > 0 ||
                changesSummary.deletions > 0 ? (
                  <>
                    <span className="[color:var(--diff-added-text)]">
                      +{changesSummary.additions}
                    </span>
                    <span className="[color:var(--diff-removed-text)]">
                      −{changesSummary.deletions}
                    </span>
                  </>
                ) : (
                  <span className="text-muted">
                    {changesSummary.files === 1
                      ? t("changesSingleFile")
                      : t("changesFileCount").replace(
                          "{count}",
                          String(changesSummary.files),
                        )}
                  </span>
                )}
              </span>
            ) : (
              <span className="ml-auto text-[12px] leading-[18px] text-muted">
                {t("changesNone")}
              </span>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
