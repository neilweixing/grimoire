import { useState } from "react";
import { ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import {
  ArrowUp,
  ListPlus,
  Square,
  SquarePen,
  LoaderCircle,
} from "lucide-react";
import { useI18n } from "../../i18n/i18n";
import { attachmentReference, splitAttachmentReferences } from "@grimoire/core";

export function ComposerSendControls({ disabled }: { disabled: boolean }) {
  const { t } = useI18n();
  const aui = useAui();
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
      {running && hasDraft && (
        <button
          type="button"
          className={
            "composer-insert-button min-h-[32px] pt-[4px] pr-[8px] pb-[4px] pl-[8px] rounded-[8px] bg-transparent text-ink text-[14px] leading-[20px] whitespace-nowrap [&:hover:not(:disabled)]:bg-accent-soft"
          }
          disabled={disabled || !canSend}
          title={t("insertMessageHint")}
          onClick={() => aui.composer.send({ steer: true })}
        >
          {t("insertMessage")}
        </button>
      )}
      {(!running || hasDraft) && (
        <button
          type="submit"
          className={
            "send-button grid [place-items:center] bg-accent [color:var(--theme-on-accent,_#fffaf5)] w-[31px] h-[31px] rounded-[50%] [&:disabled]:[background:var(--theme-disabled,_#e9dfd5)] [&:disabled]:[color:var(--theme-muted,_#ac9d8f)] [&:disabled]:opacity-[1]"
          }
          disabled={disabled || !canSend}
          aria-label={t(running ? "queueMessage" : "send")}
          title={t(running ? "queueMessageHint" : "send")}
        >
          {running ? <ListPlus size={18} /> : <ArrowUp size={20} />}
        </button>
      )}
      {running && (
        <ComposerPrimitive.Cancel
          className={
            "send-button grid [place-items:center] w-[31px] h-[31px] rounded-[50%] [&:disabled]:[background:var(--theme-disabled,_#e9dfd5)] [&:disabled]:[color:var(--theme-muted,_#ac9d8f)] [&:disabled]:opacity-[1] composer-stop-button bg-accent-soft text-text"
          }
          aria-label={t("stop")}
          title={t("stop")}
        >
          <Square size={14} fill="currentColor" />
        </ComposerPrimitive.Cancel>
      )}
    </div>
  );
}

export function ComposerQueue({
  steering,
  followUp,
  takeBack,
}: {
  steering: readonly string[];
  followUp: readonly string[];
  takeBack: () => Promise<{ steering: string[]; followUp: string[] }>;
}) {
  const { t } = useI18n();
  const aui = useAui();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const preview = (text: string) => {
    const value = splitAttachmentReferences(text);
    return [value.text, ...value.files.map((file) => file.name)]
      .filter(Boolean)
      .join(" · ");
  };
  const count = steering.length + followUp.length;
  if (!count && !error) return null;
  const edit = async () => {
    if (pending) return;
    setPending(true);
    setError(false);
    try {
      const cleared = await takeBack();
      const restored = splitAttachmentReferences(
        [...cleared.steering, ...cleared.followUp].join("\n\n"),
      );
      for (const file of restored.files) {
        if (
          aui.composer
            .getState()
            .attachments.some((item) => item.id === file.id)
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
      if (restored.text || restored.files.length) {
        const draft = aui.composer.getState().text;
        aui.composer.setText(
          restored.text
            ? draft
              ? `${restored.text}\n\n${draft}`
              : restored.text
            : draft,
        );
        document.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
      }
    } catch {
      setError(true);
    } finally {
      setPending(false);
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
        {count > 0 && (
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            disabled={pending}
            aria-label={t(
              count > 1 ? "editQueuedMessages" : "editQueuedMessage",
            )}
            title={t(count > 1 ? "editQueuedMessages" : "editQueuedMessage")}
            onClick={() => void edit()}
          >
            {pending ? (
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
      {steering.length > 0 && (
        <ul>
          {steering.map((text, index) => (
            <li key={index}>
              <span className={"queue-mode text-[12px] text-muted shrink-0"}>
                {t("queuedSteering")}
              </span>
              <span>{preview(text)}</span>
            </li>
          ))}
        </ul>
      )}
      <ul className="composer-queue-follow-up">
        <ComposerPrimitive.Queue>
          {({ queueItem }) => (
            <li key={queueItem.id}>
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
          {t("editQueueFailed")}
        </p>
      )}
    </div>
  );
}
