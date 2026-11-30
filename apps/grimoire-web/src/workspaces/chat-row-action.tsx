import { LoaderCircle, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/i18n";

export function ChatRowAction({
  running,
  title,
  onDelete,
  compact = false,
}: {
  running?: boolean;
  title: string;
  onDelete: () => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className={`relative self-center shrink-0 w-[24px] mr-[5px] ${compact ? "h-[24px]" : "h-[30px]"}`}
    >
      {running && (
        <span
          role="status"
          aria-label={t("chatRunning")}
          className="pointer-events-none absolute inset-0 inline-flex items-center justify-center text-muted group-hover/chat-row:opacity-0 group-has-[:focus-visible]/chat-row:opacity-0 [@media_(hover:_none)]:opacity-0"
        >
          <LoaderCircle
            size={13}
            className="animate-[spin_2s_linear_infinite] motion-reduce:animate-none"
          />
        </span>
      )}
      <button
        type="button"
        className="chat-delete absolute inset-0 inline-flex items-center justify-center w-full h-full rounded-[6px] bg-transparent text-muted opacity-0 group-hover/chat-row:opacity-100 group-has-[:focus-visible]/chat-row:opacity-100 focus-visible:opacity-100 [@media_(hover:_none)]:opacity-100 hover:text-text"
        aria-label={`${t("deleteChat")}: ${title}`}
        title={t("deleteChat")}
        onClick={onDelete}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
