// @vitest-environment happy-dom
import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import {
  AssistantRuntimeProvider,
  fromThreadMessageLike,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { I18nProvider } from "../i18n/i18n";
import { AssistantMessage, RunContinuationContext } from "./thread";
import { ActivityTimingProvider } from "./activity-timing";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Stage =
  | "running"
  | "waiting"
  | "parallel"
  | "concurrent"
  | "separated"
  | "thinking"
  | "empty"
  | "reasoning"
  | "answer"
  | "error"
  | "done"
  | "recovering"
  | "recovered"
  | "cancelled"
  | "cancelled-empty"
  | "cancelled-answer"
  | "length"
  | "previous-error"
  | "interrupted";

function Fixture({ stage }: { stage: Stage }) {
  const message = useMemo(() => {
    const status =
      stage === "length"
        ? ({ type: "incomplete", reason: "length" } as const)
        : stage === "done" || stage === "recovered"
          ? ({ type: "complete", reason: "stop" } as const)
          : stage.startsWith("cancelled")
            ? ({ type: "incomplete", reason: "cancelled" } as const)
            : stage === "error" ||
                stage === "interrupted" ||
                stage === "previous-error"
              ? ({
                  type: "incomplete",
                  reason: "error",
                  error: "Request failed",
                } as const)
              : stage === "waiting"
                ? ({ type: "requires-action", reason: "interrupt" } as const)
                : ({ type: "running" } as const);
    return fromThreadMessageLike(
      {
        id: "run",
        role: "assistant",
        createdAt: new Date(10_000),
        status,
        content:
          stage === "empty" || stage === "error" || stage === "cancelled-empty"
            ? []
            : stage === "reasoning"
              ? [{ type: "reasoning", text: "Private reasoning" }]
              : stage === "answer" || stage === "cancelled-answer"
                ? [{ type: "text", text: "Answer" }]
                : [
                    {
                      type: "tool-call",
                      toolCallId: "read",
                      toolName: "read",
                      args: { path: "package.json" },
                      ...(["parallel", "concurrent"].includes(stage)
                        ? {}
                        : { result: "{}" }),
                      ...(["recovering", "recovered"].includes(stage)
                        ? { isError: true }
                        : {}),
                    },
                    ...(stage === "separated"
                      ? [{ type: "text" as const, text: "Verify the changes" }]
                      : []),
                    {
                      type: "tool-call",
                      toolCallId: "checks",
                      toolName: "bash",
                      args: { command: "pnpm typecheck" },
                      ...([
                        "thinking",
                        "parallel",
                        "done",
                        "recovering",
                        "recovered",
                        "length",
                        "interrupted",
                      ].includes(stage)
                        ? { result: "Checks passed" }
                        : {}),
                      ...(stage === "waiting"
                        ? {
                            approval: { id: "approval", prompt: "Run checks?" },
                          }
                        : {}),
                    },
                    ...(["done", "recovered", "length"].includes(stage)
                      ? [{ type: "text" as const, text: "Final summary" }]
                      : []),
                  ],
      },
      "run",
      status,
    );
  }, [stage]);
  const runtime = useExternalStoreRuntime({
    messages:
      stage.startsWith("cancelled") || stage === "previous-error"
        ? [
            message,
            fromThreadMessageLike(
              { id: "next", role: "user", content: "Next question" },
              "next",
              { type: "complete", reason: "stop" },
            ),
          ]
        : [message],
    isRunning: stage !== "interrupted",
    onNew: async () => {},
  });
  return (
    <I18nProvider>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root>
          <ActivityTimingProvider
            messages={[
              { role: "assistant", timestamp: 1000, durationMs: 1000 },
              { role: "toolResult", timestamp: 8000 },
              { role: "assistant", timestamp: 10_000, durationMs: 23_000 },
            ]}
          >
            <ThreadPrimitive.Messages
              components={{ AssistantMessage, UserMessage: () => null }}
            />
          </ActivityTimingProvider>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </I18nProvider>
  );
}

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
});

async function render(stage: Stage) {
  if (!root) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(<Fixture stage={stage} />));
}

async function toggle(details: HTMLDetailsElement, open: boolean) {
  await act(async () => {
    details.open = open;
    details.dispatchEvent(new Event("toggle"));
  });
}

function commandDetails() {
  return [...container.querySelectorAll<HTMLDetailsElement>(".tool-call")].find(
    (element) => element.textContent?.includes("pnpm typecheck"),
  )!;
}

describe("continuous tool groups", () => {
  it("shows one current summary and expands both completed and running calls", async () => {
    await render("running");
    expect(container.querySelectorAll(".tool-batch")).toHaveLength(1);
    const group = container.querySelector<HTMLDetailsElement>(".tool-batch")!;
    expect(group.querySelector(":scope > summary")!.textContent).toContain(
      "正在运行命令",
    );
    expect(group.querySelector(":scope > summary")!.textContent).toContain(
      "pnpm typecheck",
    );
    expect(group.querySelector(":scope > summary")!.textContent).not.toContain(
      "并行",
    );
    await toggle(group, true);
    expect(group.querySelectorAll(".tool-call")).toHaveLength(2);
    expect(group.querySelector('[data-state="success"]')).not.toBeNull();
    expect(group.querySelector('[data-state="running"]')).not.toBeNull();
  });

  it("summarizes a running call even when a later parallel call has completed", async () => {
    await render("parallel");
    expect(container.querySelectorAll(".tool-batch")).toHaveLength(1);
    const summary = container.querySelector(".tool-batch > summary")!;
    expect(summary.textContent).toContain("package.json");
    expect(summary.textContent).not.toContain("pnpm typecheck");
    expect(summary.textContent).not.toContain("项进行中");
    expect(summary.querySelector(".lucide-file-text")).not.toBeNull();
  });

  it("counts only unfinished calls as concurrent", async () => {
    await render("concurrent");
    expect(container.querySelectorAll(".tool-batch")).toHaveLength(1);
    expect(
      container.querySelector(".tool-batch > summary")!.textContent,
    ).toContain("2 项进行中");
  });

  it("keeps separate groups on either side of a progress message", async () => {
    await render("separated");
    expect(container.querySelectorAll(".tool-batch")).toHaveLength(2);
    const activity = container.querySelector(".tool-activity-content")!;
    expect(activity.textContent!.indexOf("package.json")).toBeLessThan(
      activity.textContent!.indexOf("Verify the changes"),
    );
    expect(activity.textContent!.indexOf("Verify the changes")).toBeLessThan(
      activity.textContent!.indexOf("pnpm typecheck"),
    );
  });

  it("keeps approval waiting in the same group as completed calls", async () => {
    await render("waiting");
    expect(container.querySelectorAll(".tool-batch")).toHaveLength(1);
    const group = container.querySelector<HTMLDetailsElement>(".tool-batch")!;
    expect(group.querySelector(":scope > summary")!.textContent).toContain(
      "等待",
    );
    await toggle(group, true);
    expect(group.querySelectorAll(".tool-call")).toHaveLength(2);
  });
});

describe("tool disclosure continuity", () => {
  it("keeps the group and command details open when a completed call merges into history", async () => {
    await render("running");
    await toggle(container.querySelector(".activity-current")!, true);
    await toggle(commandDetails(), true);
    expect(commandDetails().open).toBe(true);

    await render("thinking");

    expect(container.querySelector(".activity-current")).toBeNull();
    expect(
      container.querySelector<HTMLDetailsElement>(".tool-batch")!.open,
    ).toBe(true);
    expect(commandDetails().open).toBe(true);
    expect(commandDetails().textContent).toContain("Checks passed");
  });

  it("retains an explicitly closed command across approval and completion", async () => {
    await render("running");
    await toggle(container.querySelector(".activity-current")!, true);
    await toggle(commandDetails(), true);
    await render("waiting");
    expect(commandDetails().open).toBe(true);
    await toggle(commandDetails(), false);

    await render("thinking");

    expect(
      container.querySelector<HTMLDetailsElement>(".tool-batch")!.open,
    ).toBe(true);
    expect(commandDetails().open).toBe(false);
  });
});

describe("first reply feedback", () => {
  it.each(["answer", "running", "error"] as const)(
    "shows feedback through hidden reasoning and removes it on %s",
    async (stage) => {
      await render("empty");
      expect(container.querySelector(".initial-reply-status")).not.toBeNull();

      await render("reasoning");
      expect(container.querySelector(".initial-reply-status")).not.toBeNull();
      expect(container.textContent).not.toContain("Private reasoning");

      await render(stage);
      expect(container.querySelector(".initial-reply-status")).toBeNull();
    },
  );
});

describe("activity disclosure lifecycle", () => {
  it("keeps progress accessible without a disclosure heading during execution", async () => {
    await render("thinking");
    const details =
      container.querySelector<HTMLDetailsElement>(".tool-activity")!;
    expect(details.open).toBe(true);
    expect(details.querySelector("summary")!.hidden).toBe(true);
    expect(container.querySelector(".tool-batch")).not.toBeNull();
  });

  it("collapses completed activity while leaving the final answer visible", async () => {
    await render("thinking");
    await render("done");
    const details =
      container.querySelector<HTMLDetailsElement>(".tool-activity")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.hidden).toBe(false);
    expect(details.querySelector("summary")!.textContent).toContain(
      "用时 32秒",
    );
    expect(container.querySelector(".assistant-answer")!.textContent).toContain(
      "Final summary",
    );
    await toggle(details, true);
    expect(container.querySelector(".tool-batch")).not.toBeNull();
  });

  it("does not promote a tool failure into a warning when the run completes", async () => {
    await render("recovered");
    const summary = container.querySelector(".tool-activity > summary")!;
    expect(summary.querySelector(".lucide-triangle-alert")).toBeNull();
    expect(summary.textContent).not.toContain("未完成");
  });

  it("keeps recovered calls successful without carrying the earlier failure into the latest summary", async () => {
    await render("recovering");
    let activity =
      container.querySelector<HTMLDetailsElement>(".tool-activity")!;
    let group = container.querySelector<HTMLDetailsElement>(".tool-batch")!;
    expect(group.querySelector("summary")!.textContent).toContain("已运行命令");
    expect(
      group.querySelector(":scope > summary .lucide-triangle-alert"),
    ).toBeNull();
    await toggle(group, true);
    const calls = group.querySelectorAll<HTMLDetailsElement>(".tool-call");
    expect(calls[0]!.dataset.state).toBe("failed");
    expect(calls[1]!.dataset.state).toBe("success");
    await toggle(calls[0]!, true);
    await toggle(calls[1]!, true);
    expect(calls[0]!.querySelector('[role="status"]')!.textContent).toContain(
      "失败",
    );
    expect(calls[1]!.querySelector('[role="status"]')!.textContent).toContain(
      "成功",
    );
    expect(
      calls[1]!.querySelector('[role="status"] .lucide-triangle-alert'),
    ).toBeNull();
    await render("recovered");
    activity = container.querySelector<HTMLDetailsElement>(".tool-activity")!;
    await toggle(activity, true);
    group = container.querySelector<HTMLDetailsElement>(".tool-batch")!;
    expect(
      group.querySelector(":scope > summary .lucide-triangle-alert"),
    ).toBeNull();
    expect(group.querySelector('[data-state="success"]')).not.toBeNull();
  });

  it("keeps cancelled tool history accessible without warning on a new question", async () => {
    await render("cancelled");
    const history =
      container.querySelector<HTMLDetailsElement>(".tool-activity")!;
    expect(history.open).toBe(false);
    expect(history.querySelector("summary")!.textContent).toContain(
      "已停止 · 用时 32秒",
    );
    expect(history.querySelector("summary")!.textContent).not.toContain(
      "未完成",
    );
    expect(history.querySelector("summary .lucide-triangle-alert")).toBeNull();
    expect(container.querySelector(".stopped")).toBeNull();
    await toggle(history, true);
    const batch = history.querySelector<HTMLDetailsElement>(".tool-batch")!;
    expect(batch.querySelector("summary")!.textContent).toContain("已取消");
    await toggle(batch, true);
    expect(batch.querySelector('[data-state="cancelled"]')).not.toBeNull();
    expect(batch.querySelector('[data-state="success"]')).not.toBeNull();
  });

  it("omits an empty cancelled turn but retains partial answers before the next question", async () => {
    await render("cancelled-empty");
    expect(container.querySelector('[data-message-id="run"]')).toBeNull();
    expect(container.querySelector(".initial-reply-status")).not.toBeNull();
    await render("cancelled-answer");
    expect(container.textContent).toContain("Answer");
    expect(container.querySelector(".stopped")).toBeNull();
  });

  it("keeps a transient request failure quiet while the task continues", async () => {
    await render("error");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).not.toContain("Request failed");
    await render("previous-error");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("Request failed");
  });

  it("shows the request error once without a second activity warning", async () => {
    await render("interrupted");
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(container.querySelector('[role="alert"]')!.textContent).toContain(
      "Request failed",
    );
    expect(
      container.querySelector(".tool-activity > summary")!.textContent,
    ).not.toContain("执行未完成");
    expect(container.querySelectorAll(".lucide-triangle-alert")).toHaveLength(
      1,
    );
  });

  it("keeps the partial answer and explains the length limit without an error", async () => {
    await render("length");
    expect(container.textContent).toContain("Final summary");
    expect(
      container.querySelector(".assistant-message")!.textContent,
    ).toContain("输出长度上限");
    expect(
      container.querySelector('[role="alert"], .lucide-triangle-alert'),
    ).toBeNull();
  });
});

const savedPlan = {
  id: "48a314ee-689a-4a8a-9810-512fd48b389a",
  revision: 2,
  title: "Saved task progress",
  status: "completed",
  steps: [
    { id: "inspect", title: "Inspect the code", status: "completed" },
    { id: "verify", title: "Verify the result", status: "completed" },
  ],
};
function PlanHistoryFixture({ rejected = false }: { rejected?: boolean }) {
  const messages = useMemo(
    () => [
      fromThreadMessageLike(
        {
          id: "history",
          role: "assistant",
          status: { type: "complete", reason: "stop" },
          content: [
            {
              type: "tool-call",
              toolName: "update_plan",
              toolCallId: "plan-call",
              args: { title: "Unaccepted draft title" },
              result: JSON.stringify(
                rejected ? { accepted: false, plan: savedPlan } : savedPlan,
              ),
              isError: rejected,
            },
            { type: "text", text: "Final answer" },
          ],
        },
        "history",
        { type: "complete", reason: "stop" },
      ),
      fromThreadMessageLike(
        {
          id: "next-user",
          role: "user",
          content: [{ type: "text", text: "A new question" }],
        },
        "next-user",
        { type: "complete", reason: "stop" },
      ),
    ],
    [rejected],
  );
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
  });
  return (
    <I18nProvider>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root>
          <ActivityTimingProvider messages={[]}>
            <ThreadPrimitive.Messages
              components={{ AssistantMessage, UserMessage: () => null }}
            />
          </ActivityTimingProvider>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </I18nProvider>
  );
}

describe("historical tool records", () => {
  it.each([false, true])(
    "keeps removed plan tools as ordinary read-only history (rejected: %s)",
    async (rejected) => {
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      await act(async () =>
        root!.render(<PlanHistoryFixture rejected={rejected} />),
      );
      await toggle(container.querySelector(".tool-activity")!, true);
      const group = container.querySelector<HTMLDetailsElement>(".tool-batch");
      if (group) await toggle(group, true);
      const call = container.querySelector<HTMLDetailsElement>(".tool-call")!;
      await toggle(call, true);
      expect(call.dataset.state).toBe(rejected ? "failed" : "success");
      expect(call.querySelector(".tool-output")!.textContent).toContain(
        "Saved task progress",
      );
      expect(call.querySelectorAll("li")).toHaveLength(0);
      expect(call.querySelector("button")).toBeNull();
      expect(container.textContent).toContain("Final answer");
    },
  );
});

type TurnSnapshot = {
  id: string;
  toolCallId: string;
  path: string;
  answer?: string;
  status:
    | { type: "running" }
    | { type: "complete"; reason: "stop" }
    | { type: "incomplete"; reason: "cancelled" };
  toolDone?: boolean;
};

function MultiTurnFixture({
  turns,
  isRunning,
  inserting = false,
}: {
  turns: readonly TurnSnapshot[];
  isRunning: boolean;
  inserting?: boolean;
}) {
  const messages = useMemo(
    () =>
      turns.flatMap((turn, index) => [
        fromThreadMessageLike(
          {
            id: `user-${turn.id}`,
            role: "user",
            createdAt: new Date(index * 10_000 + 1000),
            content: [{ type: "text", text: `Question ${turn.id}` }],
          },
          `user-${turn.id}`,
          { type: "complete", reason: "stop" },
        ),
        fromThreadMessageLike(
          {
            id: `assistant-${turn.id}`,
            role: "assistant",
            createdAt: new Date(index * 10_000 + 5000),
            status: turn.status,
            content: [
              {
                type: "tool-call",
                toolCallId: turn.toolCallId,
                toolName: "read",
                args: { path: turn.path },
                ...(turn.toolDone ? { result: "ok" } : {}),
              },
              ...(turn.answer
                ? [{ type: "text" as const, text: turn.answer }]
                : []),
            ],
          },
          `assistant-${turn.id}`,
          turn.status,
        ),
      ]),
    [turns],
  );
  const timing = useMemo(
    () =>
      turns.flatMap((_, index) => [
        { role: "user", timestamp: index * 10_000 + 1000 },
        {
          role: "assistant",
          timestamp: index * 10_000 + 5000,
          durationMs: 4000,
        },
      ]),
    [turns],
  );
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    onNew: async () => {},
  });
  return (
    <I18nProvider>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root>
          <RunContinuationContext.Provider value={inserting}>
            <ActivityTimingProvider messages={timing}>
              <ThreadPrimitive.Messages
                components={{ AssistantMessage, UserMessage: () => null }}
              />
            </ActivityTimingProvider>
          </RunContinuationContext.Provider>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </I18nProvider>
  );
}

describe("appended turn activity collapse", () => {
  async function renderTurns(
    turns: readonly TurnSnapshot[],
    isRunning: boolean,
    inserting = false,
  ) {
    if (!root) {
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
    }
    await act(async () =>
      root!.render(
        <MultiTurnFixture
          turns={turns}
          isRunning={isRunning}
          inserting={inserting}
        />,
      ),
    );
  }

  const activities = () => [
    ...container.querySelectorAll<HTMLDetailsElement>(".tool-activity"),
  ];

  it("keeps earlier turns from the same active run open while appended turns run, then collapses them together", async () => {
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          status: { type: "running" },
        },
      ],
      true,
    );
    expect(activities()).toHaveLength(1);
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[0]!.dataset.active).toBe("true");
    expect(activities()[0]!.querySelector("summary")!.hidden).toBe(true);

    // First appended turn starts: Turn 1 settles as a message, but the run is still active.
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          answer: "First answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "2",
          toolCallId: "call-2",
          path: "second.ts",
          status: { type: "running" },
        },
      ],
      true,
    );
    expect(activities()).toHaveLength(2);
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[0]!.dataset.active).toBe("true");
    expect(activities()[0]!.querySelector("summary")!.hidden).toBe(true);
    expect(activities()[0]!.querySelector(".animate-tool-flow")).toBeNull();
    expect(activities()[1]!.open).toBe(true);
    expect(activities()[1]!.dataset.active).toBe("true");
    expect(activities()[1]!.querySelector(".animate-tool-flow")).not.toBeNull();

    // A second appended turn starts in the same run: Turns 1 and 2 stay open.
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          answer: "First answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "2",
          toolCallId: "call-2",
          path: "second.ts",
          answer: "Second answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "3",
          toolCallId: "call-3",
          path: "third.ts",
          status: { type: "running" },
        },
      ],
      true,
    );
    expect(activities()).toHaveLength(3);
    expect(activities().every((details) => details.open)).toBe(true);
    expect(
      activities().every((details) => details.dataset.active === "true"),
    ).toBe(true);

    // Once all appended turns finish, every turn from the run collapses together.
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          answer: "First answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "2",
          toolCallId: "call-2",
          path: "second.ts",
          answer: "Second answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "3",
          toolCallId: "call-3",
          path: "third.ts",
          answer: "Third answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
      ],
      false,
    );
    expect(activities().every((details) => !details.open)).toBe(true);
    expect(
      activities().every((details) => details.dataset.active === undefined),
    ).toBe(true);
    expect(
      activities().every(
        (details) => !details.querySelector("summary")!.hidden,
      ),
    ).toBe(true);

    // Individual disclosures remain manually expandable afterward.
    await toggle(activities()[0]!, true);
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[1]!.open).toBe(false);
  });

  it("leaves previously settled turns untouched when a later run starts and finishes", async () => {
    await renderTurns(
      [
        {
          id: "old-closed",
          toolCallId: "call-old-1",
          path: "closed.ts",
          answer: "Closed answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "old-opened",
          toolCallId: "call-old-2",
          path: "opened.ts",
          answer: "Opened answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
      ],
      false,
    );
    await toggle(activities()[1]!, true);
    expect(activities()[0]!.open).toBe(false);
    expect(activities()[1]!.open).toBe(true);

    // Start a brand-new run after the earlier turns had already settled.
    await renderTurns(
      [
        {
          id: "old-closed",
          toolCallId: "call-old-1",
          path: "closed.ts",
          answer: "Closed answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "old-opened",
          toolCallId: "call-old-2",
          path: "opened.ts",
          answer: "Opened answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "new",
          toolCallId: "call-new",
          path: "new.ts",
          status: { type: "running" },
        },
      ],
      true,
    );
    expect(activities()[0]!.open).toBe(false);
    expect(activities()[1]!.open).toBe(true);
    expect(activities()[1]!.dataset.active).toBeUndefined();
    expect(activities()[2]!.open).toBe(true);
    expect(activities()[2]!.dataset.active).toBe("true");

    await renderTurns(
      [
        {
          id: "old-closed",
          toolCallId: "call-old-1",
          path: "closed.ts",
          answer: "Closed answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "old-opened",
          toolCallId: "call-old-2",
          path: "opened.ts",
          answer: "Opened answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
        {
          id: "new",
          toolCallId: "call-new",
          path: "new.ts",
          answer: "New answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
      ],
      false,
    );
    expect(activities()[0]!.open).toBe(false);
    expect(activities()[1]!.open).toBe(true);
    expect(activities()[2]!.open).toBe(false);
  });

  it("keeps the interrupted turn open across insert-now handoff and collapses them together after completion", async () => {
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "running" },
        },
      ],
      true,
      false,
    );
    expect(activities()[0]!.open).toBe(true);

    // Insert-now cancels the model reply before starting the queued message.
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
      ],
      false,
      true,
    );
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[0]!.dataset.active).toBe("true");

    // Replacement run begins (agent_start arrives before user message).
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
      ],
      true,
      false,
    );
    expect(activities()[0]!.open).toBe(true);

    // Appended turn executes, then settles.
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
        {
          id: "2",
          toolCallId: "call-2",
          path: "second.ts",
          status: { type: "running" },
        },
      ],
      true,
      false,
    );
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[1]!.open).toBe(true);

    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
        {
          id: "2",
          toolCallId: "call-2",
          path: "second.ts",
          answer: "Inserted answer",
          toolDone: true,
          status: { type: "complete", reason: "stop" },
        },
      ],
      false,
      false,
    );
    expect(activities()[0]!.open).toBe(false);
    expect(activities()[1]!.open).toBe(false);
  });

  it("keeps an interrupted turn open as paused if insert-now fails without starting a new run", async () => {
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "running" },
        },
      ],
      true,
      false,
    );
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
      ],
      false,
      true,
    );
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[0]!.dataset.active).toBe("true");
    expect(container.querySelector(".stopped")).toBeNull();

    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
      ],
      false,
      false,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[0]!.dataset.active).toBeUndefined();
    expect(activities()[0]!.dataset.paused).toBe("true");
    expect(activities()[0]!.querySelector("summary")!.hidden).toBe(false);
    expect(activities()[0]!.querySelector("summary")!.textContent).toContain(
      "已停止 · 用时",
    );
    expect(container.querySelector(".stopped")).not.toBeNull();
  });

  it("freezes a stopped latest turn open without nested scrolling, allows manual collapse, and archives it on the next message", async () => {
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "running" },
        },
      ],
      true,
    );
    expect(activities()[0]!.open).toBe(true);
    expect(activities()[0]!.dataset.active).toBe("true");
    expect(activities()[0]!.querySelector(".animate-tool-flow")).not.toBeNull();

    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
      ],
      false,
    );
    const paused = activities()[0]!;
    expect(paused.open).toBe(true);
    expect(paused.dataset.active).toBeUndefined();
    expect(paused.dataset.paused).toBe("true");
    expect(paused.querySelector("summary")!.hidden).toBe(false);
    expect(paused.querySelector("summary")!.textContent).toContain(
      "已停止 · 用时",
    );
    expect(paused.querySelector(".animate-tool-flow")).toBeNull();
    const content = paused.querySelector(".tool-activity-content")!;
    expect(content.className).toContain("max-h-none");
    expect(content.className).not.toContain("max-h-[480px]");
    expect(container.querySelector(".stopped")).not.toBeNull();

    await toggle(paused, false);
    expect(activities()[0]!.open).toBe(false);
    await toggle(paused, true);
    expect(activities()[0]!.open).toBe(true);

    // Sending a follow-up turn archives the earlier stopped turn.
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
        {
          id: "2",
          toolCallId: "call-2",
          path: "second.ts",
          status: { type: "running" },
        },
      ],
      true,
    );
    expect(activities()[0]!.open).toBe(false);
    expect(activities()[0]!.dataset.paused).toBeUndefined();
    expect(activities()[0]!.querySelector("summary")!.textContent).toContain(
      "已停止 · 用时",
    );
    expect(container.querySelector(".stopped")).toBeNull();
  });

  it("shows the stopped indicator below a partial answer while collapsing its tool activity", async () => {
    await renderTurns(
      [
        {
          id: "1",
          toolCallId: "call-1",
          path: "first.ts",
          answer: "Partial reply",
          toolDone: true,
          status: { type: "incomplete", reason: "cancelled" },
        },
      ],
      false,
    );
    expect(activities()[0]!.open).toBe(false);
    expect(activities()[0]!.dataset.paused).toBeUndefined();
    expect(activities()[0]!.querySelector("summary")!.textContent).toContain(
      "已停止 · 用时",
    );
    expect(container.querySelector(".assistant-answer")!.textContent).toContain(
      "Partial reply",
    );
    expect(container.querySelector(".stopped")).not.toBeNull();
  });
});
