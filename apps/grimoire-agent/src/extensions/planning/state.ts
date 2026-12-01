import { randomUUID } from "node:crypto";
import {
  PLAN_ENTRY_TYPE,
  planUpdateSchema,
  storedTaskPlanSchema,
  type TaskPlan,
} from "@grimoire/core";

/** Restore only the selected Pi branch; opening a chat never authorizes work. */
export function restorePlan(entries: readonly unknown[]): TaskPlan | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as {
      type?: string;
      customType?: string;
      data?: unknown;
    };
    if (entry.type !== "custom" || entry.customType !== PLAN_ENTRY_TYPE)
      continue;
    const parsed = storedTaskPlanSchema.safeParse(entry.data);
    if (!parsed.success) continue;
    return parsed.data.status === "active"
      ? { ...parsed.data, status: "paused", pauseReason: "restored" }
      : parsed.data;
  }
  return null;
}

export function updatePlan(
  previous: TaskPlan | null,
  input: unknown,
): TaskPlan {
  const value = planUpdateSchema.parse(input);
  if (value.revision !== (previous?.revision ?? 0))
    throw new Error(
      `Plan changed. Read the current plan and use revision ${previous?.revision ?? 0}.`,
    );
  const ids = new Set(value.steps.map((step) => step.id));
  if (ids.size !== value.steps.length)
    throw new Error("Step IDs must be unique.");
  let unfinished = false;
  let active = false;
  for (const step of value.steps) {
    if (step.status === "completed") {
      if (unfinished) throw new Error("Complete steps in order.");
    } else {
      if (step.status !== "pending") {
        if (unfinished || active)
          throw new Error(
            "Only the first unfinished step can be active or blocked.",
          );
        active = true;
      }
      unfinished = true;
    }
  }
  const newGoal = previous?.status === "completed";
  if (previous && !newGoal) {
    for (const [index, step] of previous.steps
      .filter((step) => step.status === "completed")
      .entries()) {
      const next = value.steps[index];
      if (
        !next ||
        next.id !== step.id ||
        next.status !== "completed" ||
        next.title !== step.title
      )
        throw new Error("Preserve completed steps when revising a plan.");
    }
  }
  const blocked = value.steps.some((step) => step.status === "blocked");
  return {
    ...value,
    id: !previous || newGoal ? randomUUID() : previous.id,
    revision: value.revision + 1,
    status: !unfinished ? "completed" : blocked ? "paused" : "active",
    ...(blocked ? { pauseReason: "waiting" as const } : {}),
  };
}

/** Ignore wording-only edits when checking whether automatic work made progress. */
export function planProgress(plan: TaskPlan | null) {
  return JSON.stringify(plan?.steps.map((step) => [step.id, step.status]));
}
