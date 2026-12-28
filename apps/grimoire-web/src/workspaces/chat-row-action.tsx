import { LoaderCircle } from "lucide-react";
import { useI18n } from "../i18n/i18n";

export function ChatRowAction({
  running,
  completed,
  compact = false,
}: {
  running?: boolean;
  completed?: boolean;
  compact?: boolean;
}) {
  const { t } = useI18n();
  if (!running && !completed) return null;
  return (
    <div
      className={`relative self-center shrink-0 w-[24px] mr-[5px] ${compact ? "h-[24px]" : "h-[30px]"}`}
    >
      {running ? (
        <span
          role="status"
          aria-label={t("chatRunning")}
          className="pointer-events-none absolute inset-0 inline-flex items-center justify-center text-muted"
        >
          <LoaderCircle
            size={13}
            className="animate-[spin_2s_linear_infinite] motion-reduce:animate-none"
          />
        </span>
      ) : (
        completed && (
          <span
            role="status"
            aria-label={t("chatCompleted")}
            className="chat-completed-dot pointer-events-none absolute inset-0 inline-flex items-center justify-center"
          >
            <span
              aria-hidden="true"
              className="block w-[7px] h-[7px] rounded-full bg-accent"
            />
          </span>
        )
      )}
    </div>
  );
}
