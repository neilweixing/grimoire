import { z } from "zod";

export const PLAN_ENTRY_TYPE = "grimoire:plan";
export const planStepSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(300),
    status: z.enum(["pending", "in_progress", "completed", "blocked"]),
  })
  .strict();

export const planUpdateSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    title: z.string().trim().min(1).max(300),
    steps: z.array(planStepSchema).min(1).max(50),
  })
  .strict();

export const taskPlanSchema = planUpdateSchema.extend({
  id: z.string().uuid(),
  status: z.enum(["active", "paused", "completed"]),
  pauseReason: z
    .enum([
      "stopped",
      "restored",
      "model_changed",
      "waiting",
      "error",
      "no_progress",
    ])
    .optional(),
});

export const planResponseSchema = z.object({ plan: taskPlanSchema.nullable() });

// Read historical snapshots without restoring the removed description field.
export const storedTaskPlanSchema = taskPlanSchema.extend({
  steps: z
    .array(
      planStepSchema
        .extend({ note: z.unknown().optional() })
        .transform(({ note: _note, ...step }) => step),
    )
    .min(1)
    .max(50),
});

export type PlanStep = z.infer<typeof planStepSchema>;
export type PlanUpdate = z.infer<typeof planUpdateSchema>;
export type TaskPlan = z.infer<typeof taskPlanSchema>;
