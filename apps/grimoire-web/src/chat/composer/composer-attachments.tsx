import {
  AttachmentPrimitive,
  ComposerPrimitive,
  useAuiState,
} from "@assistant-ui/react";
import { FileText, LoaderCircle, X, TriangleAlert } from "lucide-react";
import { useI18n } from "../../i18n/i18n";

function ComposerFile() {
  const { t } = useI18n();
  const attachment = useAuiState((state) => state.attachment);
  const error = attachment.status.type === "incomplete";
  return (
    <AttachmentPrimitive.Root
      className={`composer-file flex items-center gap-[8px] max-w-[280px] min-w-0 pt-[8px] pr-[10px] pb-[8px] pl-[10px] mb-[12px] [border:1px_solid_var(--border)] rounded-[12px] bg-canvas text-ink text-[13px] leading-[20px] [&_>_svg]:shrink-0 [&_>_div]:flex [&_>_div]:flex-col [&_>_div]:min-w-0 [&_>_div_>_span:first-child]:overflow-hidden [&_>_div_>_span:first-child]:text-ellipsis [&_>_div_>_span:first-child]:whitespace-nowrap [&_.icon-button]:w-[24px] [&_.icon-button]:h-[24px] [&_.icon-button]:shrink-0 ${error ? "attachment-error [&.attachment-error]:text-[color:var(--theme-danger,_#a3543c)]" : ""}`}
    >
      {attachment.status.type === "running" ? (
        <LoaderCircle size={18} className={"spin animate-grimoire-spin"} />
      ) : error ? (
        <TriangleAlert size={18} />
      ) : (
        <FileText size={18} />
      )}
      <div>
        <AttachmentPrimitive.Name />
        {error && (
          <span
            className={"attachment-error-text text-[12px] leading-[18px]"}
            role="alert"
          >
            {(attachment.status.type === "incomplete"
              ? attachment.status.message
              : "") || t("attachmentUploadFailed")}
          </span>
        )}
      </div>
      <AttachmentPrimitive.Remove
        className={
          "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
        }
        aria-label={`${t("removeAttachment")}: ${attachment.name}`}
      >
        <X size={13} />
      </AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  );
}
export function ComposerFiles() {
  return (
    <div
      className={
        "composer-files max-h-[160px] overflow-auto flex flex-wrap gap-[8px] [&:empty]:hidden"
      }
    >
      <ComposerPrimitive.Attachments
        components={{ Attachment: ComposerFile }}
      />
    </div>
  );
}
