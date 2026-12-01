// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { TaskPlan } from "@grimoire/core";
import { PlanDetails } from "./plan-card";
import { useTaskPlan } from "./use-task-plan";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const plan: TaskPlan = {
  id: "48a314ee-689a-4a8a-9810-512fd48b389a",
  revision: 1,
  title: "Implement a long task",
  status: "active",
  steps: [
    { id: "read", title: "Read existing code", status: "completed" },
    {
      id: "verify",
      title: "Verify a very long label ".repeat(10),
      status: "in_progress",
    },
  ],
};
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

it("keeps plan disclosure and pause/continue actions accessible across state changes", async () => {
  const container = document.createElement("div");
  root = createRoot(container);
  const onAction = vi.fn();
  await act(async () =>
    root!.render(
      <PlanDetails plan={plan} running disabled={false} onAction={onAction} />,
    ),
  );
  const disclosure = container.querySelector<HTMLButtonElement>(
    "button[aria-expanded]",
  )!;
  expect(disclosure.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector("ol")).toBeNull();
  await act(async () => disclosure.click());
  expect(disclosure.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelectorAll("li")).toHaveLength(2);
  await act(async () =>
    container.querySelectorAll<HTMLButtonElement>("button")[1]!.click(),
  );
  expect(onAction).toHaveBeenLastCalledWith("pause");
  await act(async () =>
    root!.render(
      <PlanDetails
        plan={{ ...plan, status: "paused", pauseReason: "stopped" }}
        running={false}
        disabled={false}
        onAction={onAction}
      />,
    ),
  );
  await act(async () =>
    container.querySelectorAll<HTMLButtonElement>("button")[1]!.click(),
  );
  expect(onAction).toHaveBeenLastCalledWith("resume");
  expect(disclosure.getAttribute("aria-expanded")).toBe("true");
  await act(async () => disclosure.click());
  expect(container.querySelector("ol")).toBeNull();
  expect(container.querySelector(".animate-grimoire-spin")).toBeNull();
});

it("collapses expanded progress on completion and permits reopening the completed steps", async () => {
  const container = document.createElement("div");
  root = createRoot(container);
  const completed = {
    ...plan,
    status: "completed" as const,
    steps: plan.steps.map((step) => ({
      ...step,
      status: "completed" as const,
    })),
  };
  const render = (value: TaskPlan) =>
    act(async () =>
      root!.render(
        <PlanDetails
          plan={value}
          running={value.status === "active"}
          disabled={false}
          onAction={() => {}}
        />,
      ),
    );
  await render(plan);
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>("button[aria-expanded]")!
      .click(),
  );
  expect(container.querySelectorAll("li")).toHaveLength(2);
  await render(completed);
  expect(container.querySelector("ol")).toBeNull();
  expect(container.textContent).toContain("2/2");
  expect(container.querySelectorAll("button")).toHaveLength(1);
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>("button[aria-expanded]")!
      .click(),
  );
  await render(completed);
  expect(container.querySelectorAll("li")).toHaveLength(2);
});

it("discards late plan responses from a different chat or workspace", async () => {
  const pending = new Map<string, (value: Response) => void>();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve) => {
          pending.set(
            `${(init.headers as Record<string, string>)["X-Grimoire-Workspace"]}:${url}`,
            resolve,
          );
        }),
    ),
  );
  const container = document.createElement("div");
  root = createRoot(container);
  function Fixture({ workspace, id }: { workspace: string; id: string }) {
    const value = useTaskPlan(workspace, id, false);
    return <span>{value.plan?.title ?? "empty"}</span>;
  }
  const response = (title: string) =>
    new Response(
      JSON.stringify({ plan: { ...plan, title, status: "paused" } }),
      { headers: { "Content-Type": "application/json" } },
    );
  await act(async () => root!.render(<Fixture workspace="one" id="a" />));
  await act(async () => root!.render(<Fixture workspace="two" id="b" />));
  expect(container.textContent).toBe("empty");
  await act(async () =>
    pending.get("two:/api/pi/threads/b/plan")!(response("B plan")),
  );
  expect(container.textContent).toBe("B plan");
  await act(async () =>
    pending.get("one:/api/pi/threads/a/plan")!(response("A plan")),
  );
  expect(container.textContent).toBe("B plan");
});

it("refreshes a paused plan when an idle chat switches model", async () => {
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          plan: {
            ...plan,
            status: "paused",
            pauseReason:
              fetch.mock.calls.length === 1 ? "stopped" : "model_changed",
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
  );
  vi.stubGlobal("fetch", fetch);
  const container = document.createElement("div");
  root = createRoot(container);
  function Fixture({ model }: { model: string }) {
    const { plan } = useTaskPlan("workspace", "chat", false, model);
    return <span>{plan?.pauseReason}</span>;
  }
  await act(async () => root!.render(<Fixture model="a" />));
  expect(container.textContent).toBe("stopped");
  await act(async () => root!.render(<Fixture model="b" />));
  expect(container.textContent).toBe("model_changed");
  expect(fetch).toHaveBeenCalledTimes(2);
});
