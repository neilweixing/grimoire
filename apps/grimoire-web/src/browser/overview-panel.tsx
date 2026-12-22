import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { FileDiff, FileText, Folder } from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { menuItemClassName, menuSurfaceClassName } from "../shared/ui/menu";
import type { ChangesSummary } from "./browser-drawer";

export function OverviewPanel({
  projectName,
  sessionId,
  open,
  onOpenChange,
  isRunning,
  changesSummary,
  onOpen,
  onHeightChange,
  onReview,
}: {
  projectName?: string;
  sessionId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isRunning: boolean;
  changesSummary?: ChangesSummary;
  onOpen?: () => void;
  onHeightChange?: (height: number | null) => void;
  onReview: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const focusOnOpen = useRef(false);
  const previousRun = useRef({ sessionId, running: false });
  const refresh = useEffectEvent(() => onOpen?.());
  const reportHeight = useEffectEvent((height: number | null) =>
    onHeightChange?.(height),
  );

  useEffect(() => {
    if (
      isRunning &&
      (!previousRun.current.running ||
        previousRun.current.sessionId !== sessionId)
    )
      onOpenChange(true);
    previousRun.current = { sessionId, running: isRunning };
  }, [isRunning, sessionId, onOpenChange]);
  useEffect(() => {
    if (open) refresh();
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !panel.current || !trigger.current) return;
    const element = panel.current;
    const host = trigger.current.closest("main");
    const place = () => {
      const anchor = trigger.current!.getBoundingClientRect();
      const inset = 12;
      const width = Math.min(252, window.innerWidth - inset * 2);
      const right = Math.min(
        window.innerWidth,
        host?.getBoundingClientRect().right ?? window.innerWidth,
      );
      const left = Math.max(inset, right - width - inset);
      const top = Math.max(
        inset,
        Math.min(anchor.bottom + 8, window.innerHeight - inset),
      );
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
      element.style.maxHeight = `${Math.max(0, window.innerHeight - top - inset)}px`;
      if (element.matches(":popover-open"))
        reportHeight(element.getBoundingClientRect().height);
    };
    place();
    element.showPopover();
    reportHeight(element.getBoundingClientRect().height);
    if (focusOnOpen.current) {
      review.current?.focus({ preventScroll: true });
      focusOnOpen.current = false;
    }
    window.addEventListener("resize", place);
    const observer = new ResizeObserver(place);
    if (host) observer.observe(host);
    return () => {
      if (element.isConnected) element.hidePopover();
      reportHeight(null);
      window.removeEventListener("resize", place);
      observer.disconnect();
    };
  }, [open]);

  return (
    <div
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (open) review.current?.focus({ preventScroll: true });
          else {
            focusOnOpen.current = true;
            onOpenChange(true);
          }
        }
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
          onOpenChange(!open);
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
          className={`overview-menu fixed inset-auto m-0 box-border w-[252px] max-w-[calc(100vw_-_24px)] [&:popover-open]:flex flex-col [&::backdrop]:bg-transparent ${menuSurfaceClassName}`}
        >
          <div className="shrink-0 px-[10px] py-[6px] text-[12px] leading-[18px] font-medium text-muted">
            {t("workspaceOverview")}
          </div>
          {projectName && (
            <div className="overview-project flex items-center gap-[8px] shrink-0 min-w-0 px-[12px] py-[8px] text-[13px] leading-[20px] text-ink">
              <Folder
                size={16}
                className="shrink-0 text-muted"
                aria-hidden="true"
              />
              <span className="min-w-0 truncate" title={projectName}>
                {projectName}
              </span>
            </div>
          )}
          <button
            ref={review}
            type="button"
            className={`overview-review-item gap-[8px] hover:bg-accent-soft ${menuItemClassName}`}
            onClick={onReview}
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
