// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { PiAgentMessage } from "@assistant-ui/react-pi";
import type { TaskPlan } from "@grimoire/core";
import { PlanCard } from "./plan-card";

vi.mock("@assistant-ui/react-pi", () => ({
  usePiRuntimeExtras: () => ({
    metadata: { id: "chat" },
    status: "idle",
    state: { messages },
    refresh: async () => {},
  }),
}));
vi.mock("../../workspaces/context", () => ({
  useWorkspace: () => ({ id: "project" }),
}));
vi.mock("./use-task-plan", () => ({
  useTaskPlan: () => ({ plan: currentPlan, reload: () => {} }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const completed: TaskPlan = {
  id: "48a314ee-689a-4a8a-9810-512fd48b389a",
  revision: 2,
  title: "Complete the task",
  status: "completed",
  steps: [{ id: "verify", title: "Verify the result", status: "completed" }],
};
let currentPlan: TaskPlan;
let messages: PiAgentMessage[];
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
});
async function render() {
  if (!root) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(<PlanCard />));
}
it("retains the current completion summary and removes it on the next turn, while preserving paused work", async () => {
  currentPlan = completed;
  messages = [
    { role: "user", content: "Run the task", timestamp: 1 },
    {
      role: "toolResult",
      toolName: "update_plan",
      toolCallId: "plan",
      content: [{ type: "text", text: JSON.stringify(completed) }],
      isError: false,
      timestamp: 2,
    },
  ];
  await render();
  expect(container.querySelector(".task-plan")).not.toBeNull();
  expect(container.querySelector("ol")).toBeNull();
  messages = [
    ...messages,
    { role: "user", content: "Another question", timestamp: 3 },
  ];
  await render();
  expect(container.querySelector(".task-plan")).toBeNull();
  await act(async () => root!.unmount());
  container.remove();
  root = undefined;
  await render();
  expect(container.querySelector(".task-plan")).toBeNull();
  currentPlan = { ...completed, status: "paused", pauseReason: "waiting" };
  await render();
  expect(container.querySelector(".task-plan")).not.toBeNull();
  expect(container.textContent).toContain("继续");
});
