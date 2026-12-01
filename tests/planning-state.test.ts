import { describe, expect, it } from "vitest";
import { PLAN_ENTRY_TYPE } from "../packages/grimoire-core/src/planning";
import {
  restorePlan,
  updatePlan,
} from "../apps/grimoire-agent/src/extensions/planning/state";

const steps = [
  { id: "inspect", title: "Inspect the code", status: "in_progress" as const },
  {
    id: "implement",
    title: "Implement and verify",
    status: "pending" as const,
  },
];
describe("ordered planning state", () => {
  it("rejects descriptions in new plan updates", () => {
    expect(() =>
      updatePlan(null, {
        revision: 0,
        title: "Goal",
        steps: [{ ...steps[0], note: "Removed description" }, steps[1]],
      }),
    ).toThrow();
  });
  it("discards historical descriptions while preserving progress and subsequent updates", () => {
    const saved = updatePlan(null, {
      revision: 0,
      title: "Goal",
      steps: [{ ...steps[0], status: "completed" }, steps[1]],
    });
    const restored = restorePlan([
      {
        type: "custom",
        customType: PLAN_ENTRY_TYPE,
        data: {
          ...saved,
          steps: saved.steps.map((step) => ({
            ...step,
            note: "Legacy details",
          })),
        },
      },
    ]);
    expect(restored).toEqual({
      ...saved,
      status: "paused",
      pauseReason: "restored",
    });
    const updated = updatePlan(restored, {
      revision: saved.revision,
      title: saved.title,
      steps: saved.steps.map((step) => ({ ...step, status: "completed" })),
    });
    expect(updated.status).toBe("completed");
    expect(updated.steps).toEqual(
      saved.steps.map((step) => ({ ...step, status: "completed" })),
    );
  });
  it("rejects stale revisions and invalid parallel or out-of-order progress", () => {
    const plan = updatePlan(null, { revision: 0, title: "Goal", steps });
    expect(() =>
      updatePlan(plan, { revision: 0, title: "Goal", steps }),
    ).toThrow("revision 1");
    expect(() =>
      updatePlan(null, {
        revision: 0,
        title: "Goal",
        steps: steps.map((step) => ({ ...step, status: "in_progress" })),
      }),
    ).toThrow("first unfinished");
    expect(() =>
      updatePlan(null, {
        revision: 0,
        title: "Goal",
        steps: [steps[0], { ...steps[1], status: "completed" }],
      }),
    ).toThrow("in order");
    expect(() =>
      updatePlan(null, {
        revision: 0,
        title: "Goal",
        steps: [steps[0], steps[0]],
      }),
    ).toThrow("unique");
  });
  it("preserves finished work while allowing revision of remaining steps", () => {
    const plan = updatePlan(null, {
      revision: 0,
      title: "Goal",
      steps: [{ ...steps[0], status: "completed" }, steps[1]],
    });
    expect(() =>
      updatePlan(plan, { revision: 1, title: "Goal", steps }),
    ).toThrow("Preserve completed");
    expect(
      updatePlan(plan, {
        revision: 1,
        title: "Goal",
        steps: [
          plan.steps[0],
          { ...steps[1], title: "A better approach", status: "in_progress" },
        ],
      }).revision,
    ).toBe(2);
  });
  it("restores the selected branch paused and leaves completed plans settled", () => {
    const plan = updatePlan(null, { revision: 0, title: "Goal", steps });
    const entry = { type: "custom", customType: PLAN_ENTRY_TYPE, data: plan };
    expect(restorePlan([entry])).toMatchObject({
      status: "paused",
      pauseReason: "restored",
    });
    expect(restorePlan([])).toBeNull();
    const completed = updatePlan(plan, {
      revision: 1,
      title: "Goal",
      steps: steps.map((step) => ({ ...step, status: "completed" })),
    });
    expect(restorePlan([{ ...entry, data: completed }])).toEqual(completed);
  });
});
