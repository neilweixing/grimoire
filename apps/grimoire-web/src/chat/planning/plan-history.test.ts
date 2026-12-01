import { expect, it } from "vitest";
import type { PiAgentMessage } from "@assistant-ui/react-pi";
import type { TaskPlan } from "@grimoire/core";
import { planFromToolResult, showPlanInDock } from "./plan-history";

const plan: TaskPlan = {
  id: "48a314ee-689a-4a8a-9810-512fd48b389a",
  revision: 3,
  title: "Verify a task",
  status: "completed",
  steps: [{ id: "verify", title: "Verify the result", status: "completed" }],
};
const user: PiAgentMessage = {
  role: "user",
  content: "Run the task",
  timestamp: 1,
};
const result = (value: unknown = plan, isError = false): PiAgentMessage => ({
  role: "toolResult",
  toolCallId: "plan-call",
  toolName: "update_plan",
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
  timestamp: 2,
});

it("keeps completed progress for its current turn but retires it after a new user message, including after reload", () => {
  expect(showPlanInDock(plan, [user, result()])).toBe(true);
  const nextTurn = [user, result(), { ...user, timestamp: 3 }];
  expect(showPlanInDock(plan, nextTurn)).toBe(false);
  expect(showPlanInDock(structuredClone(plan), structuredClone(nextTurn))).toBe(
    false,
  );
});

it("preserves active and paused tasks across turns, and keeps model continuation within the same turn", () => {
  expect(showPlanInDock({ ...plan, status: "active" }, [user])).toBe(true);
  expect(showPlanInDock({ ...plan, status: "paused" }, [user])).toBe(true);
  expect(
    showPlanInDock(plan, [
      user,
      result(),
      {
        role: "custom",
        customType: "grimoire:plan-continue",
        content: "Continue",
        timestamp: 3,
      },
    ]),
  ).toBe(true);
});

it("does not revive a previous completed plan from a rejected update or an older plan", () => {
  expect(
    showPlanInDock(plan, [
      user,
      result(),
      user,
      result({ accepted: false, plan }, true),
    ]),
  ).toBe(false);
  expect(showPlanInDock(plan, [user, result({ ...plan, revision: 2 })])).toBe(
    false,
  );
  expect(showPlanInDock(plan, [])).toBe(false);
});

it("reads accepted historical results without restoring descriptions or treating draft data as saved progress", () => {
  expect(
    planFromToolResult(
      JSON.stringify({
        ...plan,
        steps: [{ ...plan.steps[0], note: "Old details" }],
      }),
    ),
  ).toEqual(plan);
  expect(
    planFromToolResult(
      JSON.stringify({ revision: 0, title: "Draft", steps: plan.steps }),
    ),
  ).toBeUndefined();
  expect(
    planFromToolResult(JSON.stringify({ accepted: false, plan })),
  ).toBeUndefined();
  expect(planFromToolResult("{partial")).toBeUndefined();
});
