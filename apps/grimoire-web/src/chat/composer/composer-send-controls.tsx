import { useRef, useState } from "react";
import { ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { ArrowUp, Square, SquarePen, LoaderCircle } from "lucide-react";
import { useI18n } from "../../i18n/i18n";
import {
  attachmentReference,
  splitAttachmentReferences,
  type QueueInsertResult,
} from "@grimoire/core";
import { isPiSteerQueueItemId } from "@assistant-ui/react-pi";

export function ComposerSendControls({ disabled }: { disabled: boolean }) {
  const { t } = useI18n();
  const running = useAuiState((state) => state.thread.isRunning);
  const canSend = useAuiState((state) => state.composer.canSend);
  const hasDraft = useAuiState(
    (state) =>
      Boolean(state.composer.text.trim()) ||
      state.composer.attachments.length > 0,
  );
  return (
    <div
      className={"composer-send-actions flex items-center shrink-0 gap-[8px]"}
    >
      {(!running || hasDraft) && (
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
      {running && !hasDraft && (
        <ComposerPrimitive.Cancel
          className={
            "send-button grid [place-items:center] w-[31px] h-[31px] rounded-[50%] [&:disabled]:[background:var(--theme-disabled,_#e9dfd5)] [&:disabled]:[color:var(--theme-muted,_#ac9d8f)] [&:disabled]:opacity-[1] composer-stop-button bg-accent-soft text-accent"
          }
          aria-label={t("stop")}
          title={t("stop")}
        >
          <Square size={10} fill="currentColor" strokeWidth={0} />
        </ComposerPrimitive.Cancel>
      )}
    </div>
  );
}

export function ComposerQueue({
  steering,
  followUp,
  takeBack,
  insertNow,
  disabled = false,
}: {
  steering: readonly string[];
  followUp: readonly string[];
  takeBack: () => Promise<{ steering: string[]; followUp: string[] }>;
  insertNow: () => Promise<QueueInsertResult>;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const aui = useAui();
  const [pending, setPending] = useState<"edit" | "insert" | null>(null);
  const busy = useRef(false);
  const [error, setError] = useState<"edit" | "insert" | null>(null);
  const preview = (text: string) => {
    const value = splitAttachmentReferences(text);
    return [value.text, ...value.files.map((file) => file.name)]
      .filter(Boolean)
      .join(" · ");
  };
  const count = steering.length + followUp.length;
  if (!count && !error) return null;
  const restore = async (cleared: {
    steering: string[];
    followUp: string[];
  }) => {
    const restored = splitAttachmentReferences(
      [...cleared.steering, ...cleared.followUp].join("\n\n"),
    );
    const draft = aui.composer.getState().text;
    if (restored.text) {
      aui.composer.setText(
        draft ? `${restored.text}\n\n${draft}` : restored.text,
      );
    }
    for (const file of restored.files) {
      if (
        aui.composer.getState().attachments.some((item) => item.id === file.id)
      )
        continue;
      await aui.composer.addAttachment({
        id: file.id,
        type: "document",
        name: file.name,
        contentType: file.contentType,
        content: [{ type: "text", text: attachmentReference(file) }],
      });
    }
    document.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
  };
  const actOnQueue = async (action: "edit" | "insert") => {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setError(null);
    try {
      if (action === "edit") await restore(await takeBack());
      else {
        const result = await insertNow();
        if (result.status === "failed") {
          if (result.recovered) await restore(result.recovered);
          setError("insert");
        }
      }
    } catch {
      setError(action);
    } finally {
      busy.current = false;
      setPending(null);
    }
  };
  return (
    <div
      className={
        "composer-queue max-h-[120px] overflow-auto mt-[-15px] mr-[-16px] mb-[12px] ml-[-16px] pt-[6px] pr-[16px] pb-[10px] pl-[16px] [border-bottom:1px_solid_var(--border)] rounded-[23px_23px_0_0] bg-sidebar text-ink text-[13px] leading-[20px] [&_ul]:list-none [&_ul]:mt-0 [&_ul]:mr-0 [&_ul]:mb-0 [&_ul]:ml-0 [&_ul]:pt-0 [&_ul]:pr-0 [&_ul]:pb-0 [&_ul]:pl-0 [&_li]:flex [&_li]:gap-[8px] [&_li]:min-w-0 [&_li_>_span:last-child]:overflow-hidden [&_li_>_span:last-child]:text-ellipsis [&_li_>_span:last-child]:whitespace-nowrap [@media_(max-width:_759px)]:mt-[-13px] [@media_(max-width:_759px)]:mr-[-13px] [@media_(max-width:_759px)]:mb-[12px] [@media_(max-width:_759px)]:ml-[-13px] [@media_(max-width:_759px)]:pl-[13px] [@media_(max-width:_759px)]:pr-[13px]"
      }
      aria-label={t("queuedMessages")}
    >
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
              onClick={() => void actOnQueue("insert")}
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
              title={t(count > 1 ? "editQueuedMessages" : "editQueuedMessage")}
              onClick={() => void actOnQueue("edit")}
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
      <ul className="composer-queue-follow-up">
        <ComposerPrimitive.Queue>
          {({ queueItem }) => (
            <li key={queueItem.id}>
              {isPiSteerQueueItemId(queueItem.id) && (
                <span className="queue-mode text-[12px] text-muted shrink-0">
                  {t("queuedSteering")}
                </span>
              )}
              <span>
                {preview(
                  queueItem.parts
                    .filter((part) => part.type === "text")
                    .map((part) => part.text)
                    .join("\n"),
                )}
              </span>
            </li>
          )}
        </ComposerPrimitive.Queue>
      </ul>
      {error && (
        <p
          className={"error-text [color:var(--theme-danger,_#a05f45)]"}
          role="alert"
        >
          {t(error === "insert" ? "insertQueueFailed" : "editQueueFailed")}
        </p>
      )}
    </div>
  );
}
