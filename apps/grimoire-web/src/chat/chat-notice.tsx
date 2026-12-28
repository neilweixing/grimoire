import { useState } from "react";
import { Check, ChevronRight, Copy, TriangleAlert, X } from "lucide-react";
import { writeClipboardText } from "../desktop/clipboard";
import { useI18n } from "../i18n/i18n";

export function ChatNotice({
  message,
  details,
  tone = "danger",
  role = "alert",
  action,
  onDismiss,
}: {
  message: string;
  details?: string;
  tone?: "danger" | "warning";
  role?: "alert" | "status";
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    const content =
      details && details !== message ? `${message}\n${details}` : message;
    void writeClipboardText(content)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  const palette =
    tone === "warning"
      ? "[background:var(--theme-warning-soft,_#f7f0e5)] [border:1px_solid_var(--theme-warning-border,_#e6d5b8)] [color:var(--theme-warning,_#8a6d3b)]"
      : "[background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)]";

  return (
    <div
      className={`chat-notice error-banner rounded-[8px] px-[12px] py-[10px] text-[12px] leading-[18px] my-[10px] ${palette}`}
      role={role}
    >
      <div className="flex items-start gap-[8px]">
        <TriangleAlert size={15} className="shrink-0 mt-[1.5px]" />
        <div className="flex-1 min-w-0">
          <div className="[overflow-wrap:anywhere]">{message}</div>
          {(action || details) && (
            <div className="mt-[6px] flex flex-wrap items-center gap-[8px]">
              {action && (
                <button
                  type="button"
                  className="inline-flex items-center justify-center gap-[6px] rounded-[6px] bg-transparent px-[8px] py-[4px] text-[12px] leading-[18px] text-ink [border:1px_solid_var(--border)] hover:bg-accent-soft"
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
              )}
              {details && (
                <>
                  <button
                    type="button"
                    className="inline-flex items-center gap-[4px] rounded-[6px] bg-transparent px-[6px] py-[3px] text-[12px] leading-[18px] text-text hover:bg-accent-soft"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((value) => !value)}
                  >
                    <ChevronRight
                      size={14}
                      className={`shrink-0 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
                    />
                    {t("errorDetails")}
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-[4px] rounded-[6px] bg-transparent px-[6px] py-[3px] text-[12px] leading-[18px] text-text hover:bg-accent-soft"
                    onClick={handleCopy}
                  >
                    {copied ? (
                      <Check size={13} className="shrink-0" />
                    ) : (
                      <Copy size={13} className="shrink-0" />
                    )}
                    {copied ? t("copied") : t("copyError")}
                  </button>
                </>
              )}
            </div>
          )}
          {details && expanded && (
            <pre className="mt-[8px] mb-0 max-h-[160px] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[6px] bg-surface px-[10px] py-[8px] text-[length:var(--font-size-code)] leading-[20px] font-[family-name:var(--font-mono)] text-text [border:1px_solid_var(--border)]">
              {details}
            </pre>
          )}
        </div>
        {onDismiss && (
          <button
            type="button"
            className="icon-button inline-flex items-center justify-center shrink-0 w-[24px] h-[24px] rounded-[6px] bg-transparent text-muted hover:bg-accent-soft hover:text-ink"
            aria-label={t("close")}
            onClick={onDismiss}
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
