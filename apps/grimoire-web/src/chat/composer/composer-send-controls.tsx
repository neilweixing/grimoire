import { ComposerPrimitive, useAuiState } from "@assistant-ui/react";
import { ArrowUp, Square, SquarePen, LoaderCircle, X } from "lucide-react";
import { useI18n } from "../../i18n/i18n";
import { splitAttachmentReferences } from "@grimoire/core";
import type { QueueActions, QueueControls } from "../use-queue-actions";
import { textOf } from "../pi-client";
import { isPiSteerQueueItemId } from "@assistant-ui/react-pi";

export function ComposerSendControls({
  disabled,
  stopCompaction,
}: {
  disabled: boolean;
  stopCompaction?: { run: () => void; stopping?: boolean } | undefined;
}) {
  const { t } = useI18n();
  const running = useAuiState((state) => state.thread.isRunning);
  const canSend = useAuiState((state) => state.composer.canSend);
  const hasDraft = useAuiState(
    (state) =>
      Boolean(state.composer.text.trim()) ||
      state.composer.attachments.length > 0,
  );
  const Stop = stopCompaction ? "button" : ComposerPrimitive.Cancel;
  const stopLabel = t(stopCompaction ? "stopCompaction" : "stop");
  return (
    <div
      className={"composer-send-actions flex items-center shrink-0 gap-[8px]"}
    >
      {!stopCompaction && (!running || hasDraft) && (
        <button
          type="submit"
          className={
            "send-button grid [place-items:center] bg-accent [color:var(--theme-on-accent,_#fffaf5)] w-[31px] h-[31px] rounded-[50%] [&:disabled]:[background:var(--theme-disabled,_#e9dfd5)] [&:disabled]:[color:var(--theme-muted,_#ac9d8f)] [&:disabled]:opacity-[1]"
          }
          disabled={disabled || !canSend}
          aria-label={t("send")}
          title={t(running ? "queueMessageHint" : "send")}
        >
          <ArrowUp size={20} />
        </button>
      )}
      {(stopCompaction || (running && !hasDraft)) && (
        <Stop
          type="button"
          onClick={stopCompaction?.run}
          disabled={stopCompaction?.stopping}
          className={
            "send-button grid [place-items:center] w-[31px] h-[31px] rounded-[50%] [&:disabled]:[background:var(--theme-disabled,_#e9dfd5)] [&:disabled]:[color:var(--theme-muted,_#ac9d8f)] [&:disabled]:opacity-[1] composer-stop-button bg-accent-soft text-accent"
          }
          aria-label={stopLabel}
          title={stopLabel}
        >
          <Square size={10} fill="currentColor" strokeWidth={0} />
        </Stop>
      )}
    </div>
  );
}

export function ComposerQueue({
  actions,
  controls,
  disabled = false,
}: {
  actions: QueueActions;
  controls: QueueControls;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { pending, notice, dismiss, run } = actions;
  const { steering, followUp } = controls.queue;
  const count = steering.length + followUp.length;
  if (!count && !notice) return null;
  const preview = (text: string) => {
    const value = splitAttachmentReferences(text);
    return [value.text, ...value.files.map((file) => file.name)]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <div
      className={
        "composer-queue max-h-[120px] overflow-auto mt-[-15px] mr-[-16px] mb-[12px] ml-[-16px] pt-[6px] pr-[16px] pb-[10px] pl-[16px] [border-bottom:1px_solid_var(--border)] rounded-[23px_23px_0_0] bg-sidebar text-ink text-[13px] leading-[20px] [&_ul]:list-none [&_ul]:mt-0 [&_ul]:mr-0 [&_ul]:mb-0 [&_ul]:ml-0 [&_ul]:pt-0 [&_ul]:pr-0 [&_ul]:pb-0 [&_ul]:pl-0 [&_li]:flex [&_li]:gap-[8px] [&_li]:min-w-0 [&_li_>_span:last-child]:overflow-hidden [&_li_>_span:last-child]:text-ellipsis [&_li_>_span:last-child]:whitespace-nowrap [@media_(max-width:_759px)]:mt-[-13px] [@media_(max-width:_759px)]:mr-[-13px] [@media_(max-width:_759px)]:mb-[12px] [@media_(max-width:_759px)]:ml-[-13px] [@media_(max-width:_759px)]:pl-[13px] [@media_(max-width:_759px)]:pr-[13px]"
      }
      aria-label={t("queuedMessages")}
    >
      {count > 0 && (
        <div
          className={
            "composer-queue-heading flex items-center justify-between min-h-[28px] gap-[8px] text-[12px] leading-[18px] text-muted [&_>_span_>_span]:ml-[6px] [&_.icon-button]:w-[28px] [&_.icon-button]:h-[28px]"
          }
        >
          <span>
            {t("queuedMessages")} <span>{count}</span>
          </span>
          <div className="flex items-center gap-[2px]">
            {followUp.length > 0 && (
              <button
                type="button"
                className="icon-button inline-flex items-center justify-center shrink-0 w-[28px] h-[28px] rounded-[6px] bg-transparent text-muted hover:bg-accent-soft hover:text-text"
                disabled={disabled || Boolean(pending)}
                aria-label={t("insertQueuedMessages")}
                title={t("insertQueuedMessagesHint")}
                onClick={() => void run("insert", controls)}
              >
                {pending === "insert" ? (
                  <LoaderCircle size={14} className="animate-grimoire-spin" />
                ) : (
                  <ArrowUp size={14} />
                )}
              </button>
            )}
            {count > 0 && (
              <button
                type="button"
                className={
                  "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                }
                disabled={Boolean(pending)}
                aria-label={t(
                  count > 1 ? "editQueuedMessages" : "editQueuedMessage",
                )}
                title={t(
                  count > 1 ? "editQueuedMessages" : "editQueuedMessage",
                )}
                onClick={() => void run("edit", controls)}
              >
                {pending === "edit" ? (
                  <LoaderCircle
                    size={14}
                    className={"spin animate-grimoire-spin"}
                  />
                ) : (
                  <SquarePen size={14} />
                )}
              </button>
            )}
          </div>
        </div>
      )}
      <ul className="composer-queue-follow-up">
        <ComposerPrimitive.Queue>
          {({ queueItem }) => (
            <li key={queueItem.id}>
              {isPiSteerQueueItemId(queueItem.id) && (
                <span className="queue-mode text-[12px] text-muted shrink-0">
                  {t("queuedSteering")}
                </span>
              )}
              <span>{preview(textOf(queueItem.parts))}</span>
            </li>
          )}
        </ComposerPrimitive.Queue>
      </ul>
      {notice && (
        <p
          className={
            notice === "queueRecovered"
              ? "flex items-center justify-between gap-2 text-muted"
              : "error-text flex items-center justify-between gap-2 [color:var(--theme-danger,_#a05f45)]"
          }
          role={notice === "queueRecovered" ? "status" : "alert"}
        >
          {t(notice)}
          <button
            type="button"
            className="icon-button inline-flex items-center justify-center shrink-0 w-[28px] h-[28px] rounded-[6px] hover:bg-accent-soft"
            aria-label={t("close")}
            onClick={dismiss}
          >
            <X size={14} />
          </button>
        </p>
      )}
    </div>
  );
}
