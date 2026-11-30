import { useEffect, useRef } from "react";
import { LoaderCircle, Trash2, X, type LucideIcon } from "lucide-react";
import { useI18n } from "../../i18n/i18n";

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  pending,
  error,
  onCancel,
  onConfirm,
  icon: Icon = Trash2,
  tone = "danger",
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  pending: boolean;
  error?: string;
  icon?: LucideIcon;
  tone?: "danger" | "primary";
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) {
      ref.current?.showModal();
      cancel.current?.focus({ preventScroll: true });
    }
    if (!open && ref.current?.open) ref.current?.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={
        "project-dialog [&_.folder-path-control_input]:flex-1 [&_.folder-path-control_input]:min-w-0 [&_.folder-path-control_input]:mt-0 w-[520px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] pt-0 pr-0 pb-0 pl-0 overflow-y-auto [border:1px_solid_var(--border)] rounded-[18px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)] [&_header]:flex [&_header]:items-center [&_header]:justify-between [&_h2]:mt-[20px] [&_h2]:mr-0 [&_h2]:mb-[8px] [&_h2]:ml-0 [&_h2]:text-ink [&_h2]:text-[22px] [&_h2]:[font-weight:550] [&_label]:block [&_label]:mt-[18px] [&_label]:text-[12px] [&_label]:text-ink [&_input]:block [&_input]:w-full [&_input]:mt-[9px] [&_input]:pt-[11px] [&_input]:pr-[12px] [&_input]:pb-[11px] [&_input]:pl-[12px] [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[8px] [&_input]:bg-canvas [&_input]:text-ink [&_input]:text-[12px] [&_.field-hint]:mt-[9px] [&_.field-hint]:mr-0 [&_.field-hint]:mb-[22px] [&_.field-hint]:ml-0 [&_footer]:flex [&_footer]:justify-end [&_footer]:gap-[9px] [&_footer]:[border-top:1px_solid_var(--border)] [&_footer]:pt-[19px] confirm-dialog"
      }
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onCancel();
      }}
      onClick={(event) => {
        if (!pending && event.target === ref.current) onCancel();
      }}
    >
      <div
        className={
          "project-dialog-content pt-[26px] pr-[26px] pb-[26px] pl-[26px]"
        }
      >
        <header>
          <div
            className={
              "confirm-dialog-icon grid [place-items:center] w-[42px] h-[42px] rounded-[12px] [background:var(--theme-danger-soft,_#f4e5dc)] [color:var(--theme-danger,_#a3543c)]"
            }
          >
            <Icon size={21} />
          </div>
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("close")}
            disabled={pending}
            onClick={onCancel}
          >
            <X size={18} />
          </button>
        </header>
        <h2>{title}</h2>
        <p
          className={
            "confirm-description text-[13px] text-text leading-[1.9] mt-[10px] mr-0 mb-[25px] ml-0 whitespace-pre-wrap [overflow-wrap:anywhere]"
          }
        >
          {description}
        </p>
        {error && (
          <p
            className={
              "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
            }
            role="alert"
          >
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            ref={cancel}
            className={
              "project-cancel pt-[10px] pr-[16px] pb-[10px] pl-[16px] [border:1px_solid_var(--border)] rounded-[8px] bg-transparent text-[12px]"
            }
            autoFocus
            disabled={pending}
            onClick={onCancel}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            className={
              tone === "danger"
                ? "confirm-danger inline-flex items-center justify-center gap-[7px] pt-[10px] pr-[16px] pb-[10px] pl-[16px] rounded-[8px] [color:var(--theme-on-accent,_#fffaf5)] [background:var(--theme-danger,_#a3543c)] text-[12px]"
                : "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[11px] rounded-[6px]"
            }
            disabled={pending}
            onClick={onConfirm}
          >
            {pending && (
              <LoaderCircle
                size={14}
                className={"spin animate-grimoire-spin"}
              />
            )}
            {confirmLabel}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
