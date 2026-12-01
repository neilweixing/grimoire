import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  Circle,
  CirclePause,
  LoaderCircle,
} from "lucide-react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import type { TaskPlan } from "@grimoire/core";
import { useI18n } from "../../i18n/i18n";
import { useWorkspace } from "../../workspaces/context";
import { workspaceApi } from "../../workspaces/api";
import { useTaskPlan } from "./use-task-plan";
import { showPlanInDock } from "./plan-history";

const pauseLabels = {
  stopped: "planStopped",
  restored: "planRestored",
  model_changed: "planModelChanged",
  waiting: "planWaiting",
  error: "planError",
  no_progress: "planNoProgress",
} as const;
const stepLabels = {
  pending: "planStepPending",
  in_progress: "planStepActive",
  completed: "planStepCompleted",
  blocked: "planStepBlocked",
} as const;

export function PlanCard({ disabled = false }: { disabled?: boolean }) {
  const extras = usePiRuntimeExtras();
  const workspace = useWorkspace();
  const { plan, error, reload } = useTaskPlan(
    workspace.id,
    extras.metadata.id,
    extras.status === "running",
    `${extras.metadata.config?.provider}/${extras.metadata.config?.modelId}`,
  );
  const [pending, setPending] = useState<string>();
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const { t } = useI18n();
  if (!plan || !showPlanInDock(plan, extras.state.messages)) return null;
  const id = extras.metadata.id;
  const key = `${workspace.id}:${id}`;
  const act = async (action: "pause" | "resume") => {
    setPending(key);
    setFailure(undefined);
    try {
      await workspaceApi(
        workspace.id,
        `/pi/threads/${id}/${action === "pause" ? "cancel" : "plan/resume"}`,
        { method: "POST" },
      );
      reload();
      await extras.refresh();
    } catch (error) {
      setFailure({
        id: key,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setPending((previous) => (previous === key ? undefined : previous));
    }
  };
  return (
    <PlanDetails
      key={`${key}:${plan.id}`}
      plan={plan}
      running={extras.status === "running"}
      disabled={pending === key || (plan.status !== "active" && disabled)}
      error={
        failure?.id === key
          ? failure.message
          : error
            ? t("planLoadFailed")
            : undefined
      }
      onAction={act}
    />
  );
}

export function PlanDetails({
  plan,
  running,
  disabled,
  error,
  onAction,
}: {
  plan: TaskPlan;
  running: boolean;
  disabled: boolean;
  error?: string;
  onAction: (action: "pause" | "resume") => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const previousStatus = useRef(plan.status);
  useEffect(() => {
    if (plan.status === "completed" && previousStatus.current !== "completed")
      setOpen(false);
    previousStatus.current = plan.status;
  }, [plan.status]);
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const label =
    plan.status === "completed"
      ? t("planCompleted")
      : plan.status === "paused"
        ? t("planPaused")
        : t("planActive");
  return (
    <section
      aria-label={t("taskPlan")}
      className="task-plan mb-3 rounded-xl border border-border bg-surface px-4 py-3 text-[14px] leading-5 text-ink"
    >
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md bg-transparent text-left text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ChevronRight
            size={15}
            className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
          />
          <span className="min-w-0 truncate font-medium">{plan.title}</span>
          <span className="shrink-0 text-[12px] leading-[18px] text-text">
            {done}/{plan.steps.length}
          </span>
        </button>
        <span
          className="shrink-0 text-[12px] leading-[18px] text-text"
          role="status"
        >
          {label}
        </span>
        {plan.status !== "completed" &&
          (plan.status === "active" || !running) && (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onAction(plan.status === "active" ? "pause" : "resume")
              }
              className="shrink-0 rounded-md border border-border bg-transparent px-2 py-1 text-[12px] leading-[18px] text-ink hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t(plan.status === "active" ? "planPause" : "planResume")}
            </button>
          )}
      </div>
      {open && <PlanSteps plan={plan} running={running} />}
      {plan.status === "paused" && plan.pauseReason && (
        <p className="m-0 mt-2 text-[12px] leading-[18px] text-text">
          {t(pauseLabels[plan.pauseReason])}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="m-0 mt-2 text-[12px] leading-[18px] text-[color:var(--theme-danger)]"
        >
          {error}
        </p>
      )}
    </section>
  );
}

export function PlanSteps({
  plan,
  running = false,
}: {
  plan: TaskPlan;
  running?: boolean;
}) {
  const { t } = useI18n();
  return (
    <ol className="m-0 mt-3 max-h-[240px] list-none space-y-2 overflow-y-auto p-0">
      {plan.steps.map((step, index) => {
        const Icon =
          step.status === "completed"
            ? Check
            : step.status === "blocked" ||
                (step.status === "in_progress" && plan.status === "paused")
              ? CirclePause
              : step.status === "in_progress" && running
                ? LoaderCircle
                : Circle;
        return (
          <li key={step.id} className="flex items-start gap-2">
            <Icon
              size={14}
              aria-hidden="true"
              className={`mt-1 shrink-0 text-text ${Icon === LoaderCircle ? "animate-grimoire-spin motion-reduce:animate-none" : ""}`}
            />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <span className="sr-only">{t(stepLabels[step.status])}: </span>
              <span
                className={
                  step.status === "completed"
                    ? "text-text line-through"
                    : "text-ink"
                }
              >
                {index + 1}. {step.title}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
