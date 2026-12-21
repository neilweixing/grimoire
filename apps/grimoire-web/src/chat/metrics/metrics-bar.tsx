import { CircleGauge, Database, Gauge, GitBranch } from "lucide-react";
import { summarizeConversation } from "@grimoire/core";
import { useI18n } from "../../i18n/i18n";
import { Tooltip } from "../../shared/ui/tooltip";

export type ConversationMetrics = ReturnType<typeof summarizeConversation>;
const tokens = (value: number) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 1_000
      ? `${(value / 1_000).toFixed(1)}k`
      : `${Math.round(value)}`;

export function MetricsBar({
  metrics,
  branch = null,
}: {
  metrics: ConversationMetrics;
  branch?: string | null;
}) {
  const { t, locale } = useI18n();
  const number = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", {
    maximumFractionDigits: 1,
  });
  const total =
    metrics.totalTokens === null
      ? "—"
      : `${metrics.usageComplete ? "" : "≥"}${tokens(metrics.totalTokens)}`;
  const speedLabel = `${metrics.tokensPerSecond === null ? "—" : number.format(metrics.tokensPerSecond)} tok/s`;
  const tokenLabel = `${total} tok`;
  const cacheLabel = `${t("cacheHit")} ${metrics.cacheHitRate === null ? "-" : `${number.format(metrics.cacheHitRate * 100)}%${metrics.cacheComplete ? "" : ` (${t("metricsPartial")})`}`}`;
  const contextLabel = `${t("context")} ${metrics.contextUsedPercent === null ? "—" : `${number.format(metrics.contextUsedPercent)}%`}`;
  const branchLabel = `${t("gitBranch")}: ${branch || "-"}`;
  return (
    <div
      className={
        "composer-metrics flex items-center justify-center flex-wrap gap-x-[22px] gap-y-[6px] mt-[9px] min-h-[17px] text-muted text-[12px] leading-[16px] tabular-nums [@container_chat-pane_(max-width:_640px)]:flex-nowrap [@container_chat-pane_(max-width:_640px)]:gap-x-[12px]"
      }
      aria-label={t("runMetrics")}
    >
      <Tooltip content={speedLabel}>
        <span
          className={
            "metric-group inline-flex items-center gap-[5px] whitespace-nowrap [&_>_svg]:shrink-0 [@container_chat-pane_(max-width:_640px)]:justify-center [@container_chat-pane_(max-width:_640px)]:w-[32px] [@container_chat-pane_(max-width:_640px)]:h-[32px] [@container_chat-pane_(max-width:_640px)]:rounded-[6px] [@container_chat-pane_(max-width:_640px)]:[&:hover]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:hover]:text-text [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:text-text"
          }
          tabIndex={0}
          role="group"
          aria-label={speedLabel}
        >
          <Gauge size={14} aria-hidden="true" />
          <span
            className={
              "metric-details whitespace-nowrap [@container_chat-pane_(max-width:_640px)]:hidden"
            }
          >
            {speedLabel}
          </span>
        </span>
      </Tooltip>
      <Tooltip content={`${tokenLabel} · ${cacheLabel}`}>
        <span
          className={
            "metric-group inline-flex items-center gap-[5px] whitespace-nowrap [&_>_svg]:shrink-0 [@container_chat-pane_(max-width:_640px)]:justify-center [@container_chat-pane_(max-width:_640px)]:w-[32px] [@container_chat-pane_(max-width:_640px)]:h-[32px] [@container_chat-pane_(max-width:_640px)]:rounded-[6px] [@container_chat-pane_(max-width:_640px)]:[&:hover]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:hover]:text-text [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:text-text"
          }
          tabIndex={0}
          role="group"
          aria-label={`${tokenLabel} · ${cacheLabel}`}
        >
          <Database size={14} aria-hidden="true" />
          <span
            className={
              "metric-details whitespace-nowrap [@container_chat-pane_(max-width:_640px)]:hidden"
            }
          >
            {tokenLabel}
            <span
              className={"metric-separator [color:var(--theme-muted,_#b7a99b)]"}
            >
              {" "}
              ·{" "}
            </span>
            {cacheLabel}
          </span>
        </span>
      </Tooltip>
      <Tooltip content={contextLabel}>
        <span
          className={
            "metric-group inline-flex items-center gap-[5px] whitespace-nowrap [&_>_svg]:shrink-0 [@container_chat-pane_(max-width:_640px)]:justify-center [@container_chat-pane_(max-width:_640px)]:w-[32px] [@container_chat-pane_(max-width:_640px)]:h-[32px] [@container_chat-pane_(max-width:_640px)]:rounded-[6px] [@container_chat-pane_(max-width:_640px)]:[&:hover]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:hover]:text-text [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:text-text"
          }
          tabIndex={0}
          role="group"
          aria-label={contextLabel}
        >
          <CircleGauge size={14} aria-hidden="true" />
          <span
            className={
              "metric-details whitespace-nowrap [@container_chat-pane_(max-width:_640px)]:hidden"
            }
          >
            {contextLabel}
          </span>
        </span>
      </Tooltip>
      <Tooltip content={branchLabel}>
        <span
          className="metric-group inline-flex w-[128px] shrink-0 items-center gap-[5px] whitespace-nowrap [&_>_svg]:shrink-0 [@container_chat-pane_(max-width:_640px)]:justify-center [@container_chat-pane_(max-width:_640px)]:w-[32px] [@container_chat-pane_(max-width:_640px)]:h-[32px] [@container_chat-pane_(max-width:_640px)]:rounded-[6px] [@container_chat-pane_(max-width:_640px)]:[&:hover]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:hover]:text-text [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:bg-accent-soft [@container_chat-pane_(max-width:_640px)]:[&:focus-visible]:text-text"
          tabIndex={0}
          role="group"
          aria-label={branchLabel}
        >
          <GitBranch size={14} aria-hidden="true" />
          <span className="min-w-0 truncate [@container_chat-pane_(max-width:_640px)]:hidden">
            {branch || "-"}
          </span>
        </span>
      </Tooltip>
    </div>
  );
}
