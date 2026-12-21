import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  Circle,
  LoaderCircle,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import { selectUnresolvedBlockers, type TodoTask } from "@grimoire/core";
import { useI18n } from "../../i18n/i18n";
import type { ThreadTodoExecutionState } from "./use-thread-todos";

export type TodoPanelProps = {
  threadKey: string;
  tasks: readonly TodoTask[];
  counts: {
    total: number;
    pending: number;
    inProgress: number;
    completed: number;
  };
  executionState: ThreadTodoExecutionState;
  hidden?: boolean;
};

function formatProgressText(
  template: string,
  counts: { completed: number; total: number },
) {
  return template
    .replace("{completed}", String(counts.completed))
    .replace("{total}", String(counts.total));
}

// Interpolation stays in the shared t(key, params) helper; this shim keeps
// the existing progress text caller signature unchanged.

export function TodoPanel({
  threadKey,
  tasks,
  counts,
  executionState,
  hidden = false,
}: TodoPanelProps) {
  const { t } = useI18n();
  const listId = useId();
  const [manual, setManual] = useState<{
    key: string;
    expanded: boolean;
  }>();
  const [dismissedByThread, setDismissedByThread] = useState<
    Record<string, string>
  >({});

  const allCompleted = counts.total > 0 && counts.completed === counts.total;
  const completedSignature = useMemo(
    () => (allCompleted ? `${threadKey}:${JSON.stringify(tasks)}` : undefined),
    [allCompleted, threadKey, tasks],
  );
  const previousCompletedSignature = useRef(completedSignature);
  useEffect(() => {
    if (
      completedSignature !== undefined &&
      previousCompletedSignature.current !== completedSignature
    ) {
      setManual(undefined);
    }
    previousCompletedSignature.current = completedSignature;
  }, [completedSignature]);

  const showIds = useMemo(
    () => tasks.some((task) => Boolean(task.blockedBy?.length)),
    [tasks],
  );
  const activeTask = useMemo(
    () =>
      tasks.find((task) => task.status === "in_progress") ??
      tasks.find((task) => task.status === "pending"),
    [tasks],
  );

  const isDismissed =
    executionState === "completed" &&
    completedSignature !== undefined &&
    dismissedByThread[threadKey] === completedSignature;

  if (hidden || tasks.length === 0 || isDismissed) return null;

  const expanded = manual?.key === threadKey ? manual.expanded : !allCompleted;

  const toggleExpanded = () =>
    setManual({ key: threadKey, expanded: !expanded });

  const dismiss = () => {
    if (!completedSignature) return;
    setDismissedByThread((current) => ({
      ...current,
      [threadKey]: completedSignature,
    }));
  };

  const statusText =
    executionState === "completed"
      ? formatProgressText(t("todoCompletedSummary"), counts)
      : executionState === "waiting"
        ? formatProgressText(t("todoWaiting"), counts)
        : executionState === "interrupted" || executionState === "cancelled"
          ? formatProgressText(t("todoInterrupted"), counts)
          : executionState === "running"
            ? formatProgressText(t("todoRunning"), counts)
            : formatProgressText(t("todoUnfinished"), counts);

  const summaryPreview =
    !expanded && !allCompleted && activeTask
      ? activeTask.status === "in_progress" && activeTask.activeForm
        ? activeTask.activeForm
        : activeTask.subject
      : undefined;

  const HeaderIcon =
    executionState === "completed"
      ? CheckCircle2
      : executionState === "waiting" || executionState === "cancelled"
        ? Square
        : executionState === "interrupted"
          ? TriangleAlert
          : executionState === "running"
            ? LoaderCircle
            : Circle;

  const headerIconClassName =
    executionState === "running"
      ? "shrink-0 text-accent animate-grimoire-spin"
      : executionState === "interrupted"
        ? "shrink-0 text-[color:var(--theme-danger,_#a3543c)]"
        : executionState === "completed" || executionState === "cancelled"
          ? "shrink-0 text-muted"
          : "shrink-0 text-text";

  return (
    <section
      className="todo-panel mb-[10px] overflow-hidden rounded-[12px] border border-border bg-surface text-ink"
      aria-label={t("todoList")}
      data-state={executionState}
    >
      <div className="flex min-h-[36px] items-center">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-label={expanded ? t("todoCollapse") : t("todoExpand")}
          onClick={toggleExpanded}
          className={`flex min-h-[36px] min-w-0 flex-1 items-center gap-[8px] bg-transparent py-[8px] pl-[12px] text-left hover:bg-accent-soft focus-visible:[outline:2px_solid_var(--accent)] focus-visible:[outline-offset:-2px] ${
            executionState === "completed" ? "pr-[8px]" : "pr-[12px]"
          }`}
        >
          <HeaderIcon
            size={15}
            aria-hidden="true"
            className={headerIconClassName}
          />
          <span className="flex min-w-0 flex-1 items-center gap-[6px] text-[13px] leading-[20px]">
            {summaryPreview && (
              <>
                <span className="min-w-0 truncate font-medium text-ink">
                  {summaryPreview}
                </span>
                <span aria-hidden="true" className="shrink-0 text-text">
                  ·
                </span>
              </>
            )}
            <span
              className={`shrink-0 ${
                executionState === "interrupted"
                  ? "font-medium text-[color:var(--theme-danger,_#a3543c)]"
                  : executionState === "cancelled"
                    ? "text-muted"
                    : summaryPreview || allCompleted
                      ? "font-normal text-text"
                      : "font-medium text-ink"
              }`}
            >
              {statusText}
            </span>
          </span>
          <ChevronRight
            size={14}
            aria-hidden="true"
            className={`shrink-0 text-muted [transition:transform_150ms_ease] ${expanded ? "rotate-90" : ""}`}
          />
        </button>
        {executionState === "completed" && (
          <button
            type="button"
            aria-label={t("todoDismiss")}
            onClick={dismiss}
            className="mr-[4px] inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] bg-transparent text-muted hover:bg-accent-soft hover:text-ink focus-visible:[outline:2px_solid_var(--accent)] focus-visible:[outline-offset:-2px]"
          >
            <X size={14} aria-hidden="true" className="block shrink-0" />
          </button>
        )}
      </div>
      {expanded && (
        <ul
          id={listId}
          className="m-0 flex max-h-[180px] list-none flex-col gap-[2px] overflow-y-auto overscroll-contain border-t border-border px-[8px] py-[6px]"
        >
          {tasks.map((task) => {
            const isInProgress = task.status === "in_progress";
            const isCompleted = task.status === "completed";
            const isSpinning = isInProgress && executionState === "running";
            const blockers = selectUnresolvedBlockers(task, tasks);

            const ItemIcon = isCompleted
              ? CheckCircle2
              : isSpinning
                ? LoaderCircle
                : Circle;

            const iconClassName = isSpinning
              ? "mt-[2px] shrink-0 text-accent animate-grimoire-spin"
              : isInProgress
                ? "mt-[2px] shrink-0 text-accent"
                : "mt-[2px] shrink-0 text-muted";

            const primaryLabel =
              isInProgress && task.activeForm ? task.activeForm : task.subject;
            const statusLabel =
              task.status === "completed"
                ? t("todoStatusCompleted")
                : task.status === "in_progress"
                  ? t("todoStatusInProgress")
                  : t("todoStatusPending");

            return (
              <li
                key={task.id}
                className="flex min-h-[30px] min-w-0 items-start gap-[8px] px-[8px] py-[4px]"
              >
                <ItemIcon
                  size={15}
                  aria-hidden="true"
                  className={iconClassName}
                />
                <span className="sr-only">{statusLabel}: </span>
                <span className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-[8px] gap-y-[2px]">
                  {showIds && (
                    <span className="shrink-0 text-[12px] leading-[18px] text-muted tabular-nums">
                      #{task.id}
                    </span>
                  )}
                  <span
                    className={`min-w-0 flex-1 text-[13px] leading-[20px] [overflow-wrap:anywhere] ${
                      isCompleted
                        ? "text-text line-through"
                        : isInProgress
                          ? "font-medium text-ink"
                          : "text-ink"
                    }`}
                  >
                    {primaryLabel}
                  </span>
                  {blockers.length > 0 && (
                    <span className="shrink-0 text-[12px] leading-[18px] text-muted tabular-nums">
                      {t("todoBlockedBy").replace(
                        "{ids}",
                        blockers.map((id) => `#${id}`).join(", "),
                      )}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
