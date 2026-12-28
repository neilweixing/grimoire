import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { WorkspaceGitFolderStatus } from "@grimoire/core";
import {
  Database,
  FileDiff,
  FileText,
  Folder,
  FolderTree,
  GitBranch,
  Zap,
} from "lucide-react";
import type { PiMetrics } from "../chat/metrics/pi-metrics";
import { ContextMeterIcon } from "../chat/composer/composer-command-popover";
import { useI18n } from "../i18n/i18n";
import { menuItemClassName, menuSurfaceBaseClassName } from "../shared/ui/menu";
import type { ChangesSummary } from "./browser-drawer";

function formatCompactTokens(value: number) {
  return value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 1_000
      ? `${(value / 1_000).toFixed(1)}k`
      : `${Math.round(value)}`;
}

function MetricTile({
  label,
  align,
  role = "group",
  ariaValueNow,
  children,
}: {
  label: string;
  align: "left" | "center" | "right";
  role?: "group" | "progressbar";
  ariaValueNow?: number;
  children: ReactNode;
}) {
  const positionClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";
  return (
    <div
      tabIndex={0}
      role={role}
      aria-label={label}
      aria-valuemin={role === "progressbar" ? 0 : undefined}
      aria-valuemax={role === "progressbar" ? 100 : undefined}
      aria-valuenow={role === "progressbar" ? ariaValueNow : undefined}
      className="group relative flex flex-col items-center justify-center gap-[4px] min-w-0 rounded-[8px] bg-sidebar/60 px-[6px] py-[8px] text-center transition-colors hover:bg-nav-hover focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent focus-visible:-outline-offset-1"
    >
      {children}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-[calc(100%+4px)] ${positionClass} z-[10] px-[8px] py-[4px] rounded-[6px] border border-border bg-surface [box-shadow:var(--menu-shadow)] text-[12px] leading-[16px] text-ink whitespace-nowrap opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100`}
      >
        {label}
      </span>
    </div>
  );
}

function OverviewMetrics({ metrics }: { metrics: PiMetrics }) {
  const { t, locale } = useI18n();
  const number = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", {
    maximumFractionDigits: 1,
  });
  const tokenText =
    metrics.totalTokens === null
      ? "—"
      : formatCompactTokens(metrics.totalTokens);
  const tokenLabel =
    metrics.totalTokens === null ? "— tok" : `${tokenText} tok`;
  const cacheText =
    metrics.latestCacheHitRate === null
      ? "—"
      : `${number.format(metrics.latestCacheHitRate * 100)}%`;
  const cacheLabel = `${t("latestCacheHit")} ${cacheText}`;
  const contextText =
    metrics.contextUsedPercent === null
      ? "—"
      : `${number.format(metrics.contextUsedPercent)}%`;
  const contextLabel = `${t("context")} ${contextText}`;
  const contextPercent = Math.min(
    100,
    Math.max(0, metrics.contextUsedPercent ?? 0),
  );
  const highContext = contextPercent >= 85;

  return (
    <div
      className="overview-metrics grid grid-cols-3 gap-[6px] shrink-0 px-[10px] pt-[4px] pb-[8px]"
      aria-label={t("runMetrics")}
    >
      <MetricTile label={tokenLabel} align="left">
        <span className="inline-flex items-center justify-center h-[22px]">
          <Database
            size={17}
            className="shrink-0 text-accent"
            aria-hidden="true"
          />
        </span>
        <span className="w-full truncate text-[12px] leading-[16px] font-medium text-ink tabular-nums">
          {tokenText}
        </span>
      </MetricTile>
      <MetricTile label={cacheLabel} align="center">
        <span className="inline-flex items-center justify-center h-[22px]">
          <Zap
            size={17}
            className="shrink-0 [color:var(--theme-warning,_#b5812d)]"
            aria-hidden="true"
          />
        </span>
        <span className="w-full truncate text-[12px] leading-[16px] font-medium text-ink tabular-nums">
          {cacheText}
        </span>
      </MetricTile>
      <MetricTile
        label={contextLabel}
        align="right"
        role="progressbar"
        ariaValueNow={
          metrics.contextUsedPercent === null
            ? undefined
            : Math.round(contextPercent * 10) / 10
        }
      >
        <span className="inline-flex items-center justify-center h-[22px]">
          <ContextMeterIcon percent={metrics.contextUsedPercent} size={22} />
        </span>
        <span
          className={`w-full truncate text-[12px] leading-[16px] font-medium tabular-nums ${
            highContext
              ? "[color:var(--diff-removed-text)]"
              : contextPercent >= 65
                ? "[color:var(--theme-warning,_#b5812d)]"
                : "text-ink"
          }`}
        >
          {contextText}
        </span>
      </MetricTile>
    </div>
  );
}

function MarqueeText({
  active,
  title,
  children,
}: {
  active: boolean;
  title: string;
  children: ReactNode;
}) {
  const outerRef = useRef<HTMLSpanElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);
  const [marquee, setMarquee] = useState<{
    offset: number;
    duration: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!active || !outerRef.current || !innerRef.current) {
      setMarquee(null);
      return;
    }
    const overflow = Math.ceil(
      innerRef.current.scrollWidth - outerRef.current.clientWidth,
    );
    if (overflow <= 1) {
      setMarquee(null);
      return;
    }
    const duration = Math.max(1.2, Math.min(4.5, overflow / 80 + 0.6));
    setMarquee({ offset: overflow, duration });
  }, [active, title]);

  const style = marquee
    ? ({
        "--marquee-offset": `-${marquee.offset}px`,
        "--marquee-duration": `${marquee.duration}s`,
      } as CSSProperties)
    : undefined;

  return (
    <span
      ref={outerRef}
      title={title}
      data-marquee={marquee ? "true" : undefined}
      className={`min-w-0 flex-1 overflow-hidden whitespace-nowrap ${
        marquee
          ? "[mask-image:linear-gradient(to_right,black_calc(100%_-_16px),transparent)]"
          : ""
      }`}
    >
      <span
        ref={innerRef}
        style={style}
        className={
          marquee
            ? "inline-block whitespace-nowrap animate-[grimoire-marquee_var(--marquee-duration)_ease-in-out_infinite_alternate] motion-reduce:animate-none"
            : "block truncate"
        }
      >
        {children}
      </span>
    </span>
  );
}

function OverviewFolderRow({
  folder,
  onSelect,
  buttonRef,
}: {
  folder: WorkspaceGitFolderStatus;
  onSelect: (folder: string) => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState(false);
  const tooltip = folder.branch
    ? `${folder.folder} · ${folder.branch}`
    : folder.folder;

  if (!folder.isRepo) {
    return (
      <button
        ref={buttonRef}
        type="button"
        className={`overview-review-item overview-folder-item ${menuItemClassName} gap-[8px] min-w-0 hover:bg-accent-soft`}
        onMouseEnter={() => setActive(true)}
        onMouseLeave={() => setActive(false)}
        onFocus={() => setActive(true)}
        onBlur={() => setActive(false)}
        onClick={() => onSelect(folder.folder)}
      >
        <Folder size={14} className="shrink-0 text-muted" aria-hidden="true" />
        <MarqueeText active={active} title={tooltip}>
          <span className="text-text">{folder.name}</span>
        </MarqueeText>
        <span className="ml-auto shrink-0 text-[12px] leading-[18px] text-muted">
          {t("changesNotGitBadge")}
        </span>
      </button>
    );
  }

  const { files, additions, deletions } = folder.summary;

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`overview-review-item overview-folder-item ${menuItemClassName} gap-[8px] min-w-0 hover:bg-accent-soft`}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      onClick={() => onSelect(folder.folder)}
    >
      <GitBranch size={14} className="shrink-0 text-muted" aria-hidden="true" />
      <MarqueeText active={active} title={tooltip}>
        <span className="text-ink">{folder.name}</span>
        {folder.branch && <span className="text-text"> · {folder.branch}</span>}
      </MarqueeText>
      {files > 0 && (
        <span className="ml-auto shrink-0 inline-flex items-center gap-[5px] font-mono text-[12px] leading-[18px] tabular-nums">
          {additions > 0 || deletions > 0 ? (
            <>
              <span className="[color:var(--diff-added-text)]">
                +{additions}
              </span>
              <span className="[color:var(--diff-removed-text)]">
                −{deletions}
              </span>
            </>
          ) : (
            <span className="text-muted">
              {files === 1
                ? t("changesSingleFile")
                : t("changesFileCount").replace("{count}", String(files))}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

export function OverviewPanel({
  projectName,
  sessionId,
  open,
  onOpenChange,
  isRunning,
  changesSummary,
  changesFolders,
  metrics,
  onOpen,
  onHeightChange,
  onReview,
  onOpenFiles,
}: {
  projectName?: string;
  sessionId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isRunning: boolean;
  changesSummary?: ChangesSummary;
  changesFolders?: readonly WorkspaceGitFolderStatus[];
  metrics?: PiMetrics;
  onOpen?: () => void;
  onHeightChange?: (height: number | null) => void;
  onReview: (folder?: string) => void;
  onOpenFiles?: () => void;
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
  const folders = changesFolders ?? [];
  const firstRepoIndex = folders.findIndex((folder) => folder.isRepo);
  const focusTargetIndex = firstRepoIndex >= 0 ? firstRepoIndex : 0;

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
    observer.observe(element);
    return () => {
      if (element.isConnected) element.hidePopover();
      reportHeight(null);
      window.removeEventListener("resize", place);
      observer.disconnect();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !panel.current?.matches(":popover-open")) return;
    reportHeight(panel.current.getBoundingClientRect().height);
  }, [open, folders.length]);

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
          className={`overview-menu fixed inset-auto m-0 box-border w-[252px] max-w-[calc(100vw_-_24px)] [&:popover-open]:flex flex-col [&::backdrop]:bg-transparent ${menuSurfaceBaseClassName} overflow-visible`}
        >
          <div className="shrink-0 px-[10px] py-[6px] text-[12px] leading-[18px] font-medium text-muted">
            {t("workspaceOverview")}
          </div>
          {projectName && (
            <div className="overview-project flex items-center gap-[8px] shrink-0 min-w-0 px-[12px] py-[6px] text-[13px] leading-[20px] text-ink">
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
          {onOpenFiles && (
            <button
              type="button"
              className={`overview-files-item shrink-0 gap-[8px] hover:bg-accent-soft ${menuItemClassName}`}
              onClick={onOpenFiles}
            >
              <FolderTree
                size={15}
                className="shrink-0 text-muted"
                aria-hidden="true"
              />
              <span className="text-[13px] leading-[20px] text-ink">
                {t("workspaceFiles")}
              </span>
            </button>
          )}
          {metrics && <OverviewMetrics metrics={metrics} />}
          {folders.length > 0 ? (
            <>
              <div className="shrink-0 px-[10px] pt-[6px] pb-[4px] text-[12px] leading-[18px] font-medium text-muted">
                {t("workspaceChanges")}
              </div>
              <div className="flex flex-col flex-1 min-h-0 max-h-[260px] overflow-y-auto">
                {folders.map((folder, index) => (
                  <OverviewFolderRow
                    key={folder.folder}
                    folder={folder}
                    buttonRef={index === focusTargetIndex ? review : undefined}
                    onSelect={(selectedFolder) => onReview(selectedFolder)}
                  />
                ))}
              </div>
            </>
          ) : (
            <button
              ref={review}
              type="button"
              className={`overview-review-item gap-[8px] hover:bg-accent-soft ${menuItemClassName}`}
              onClick={() => onReview()}
            >
              <FileDiff size={16} className="text-muted" />
              <span className="text-[13px] leading-[20px] text-ink">
                {t("changesReview")}
              </span>
              {changesSummary && changesSummary.files > 0 ? (
                <span className="ml-auto shrink-0 inline-flex items-center gap-[6px] font-mono text-[12px] leading-[18px] tabular-nums">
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
                <span className="ml-auto shrink-0 text-[12px] leading-[18px] text-muted">
                  {t("changesNone")}
                </span>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
