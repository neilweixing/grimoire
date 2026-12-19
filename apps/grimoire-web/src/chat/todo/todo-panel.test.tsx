// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AssistantRuntimeProvider,
  fromThreadMessageLike,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { TODO_TOOL_NAME, type TodoTask } from "@grimoire/core";
import { I18nProvider } from "../../i18n/i18n";
import { AssistantMessage } from "../thread";
import { ActivityTimingProvider } from "../activity-timing";
import { TodoPanel } from "./todo-panel";
import { useThreadTodos } from "./use-thread-todos";

const fixture = vi.hoisted(() => ({
  language: "zh" as "zh" | "en",
  workspaceId: "default",
  extras: {
    metadata: { id: "thread-1" },
    status: "idle" as "idle" | "running" | "failed",
    state: {
      messages: [] as any[],
      toolExecutions: {} as Record<string, any>,
      compaction: { active: false },
      retry: { active: false, attempt: 0 },
      lastError: undefined as string | undefined,
    },
    hostUiRequests: [] as any[],
  },
  workspaceApiMock: vi.fn(
    async (): Promise<{ tasks: TodoTask[]; nextId: number }> => ({
      tasks: [],
      nextId: 1,
    }),
  ),
}));
vi.mock("../../settings/preferences", () => ({
  useUserPreferences: () => ({
    preferences: { language: fixture.language },
    update: vi.fn(),
  }),
}));
vi.mock("@assistant-ui/react-pi", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    usePiRuntimeExtras: () => fixture.extras,
  };
});
vi.mock("../../workspaces/context", () => ({
  useWorkspace: () => ({ id: fixture.workspaceId, name: "grimoire" }),
}));
vi.mock("../../workspaces/api", () => ({
  workspaceApi: (...args: unknown[]) =>
    (fixture.workspaceApiMock as (...a: unknown[]) => Promise<unknown>)(
      ...args,
    ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
});

async function renderPanel(
  props: React.ComponentProps<typeof TodoPanel>,
  language: "zh" | "en" = "zh",
) {
  fixture.language = language;
  if (!root) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () =>
    root!.render(
      <I18nProvider>
        <TodoPanel {...props} />
      </I18nProvider>,
    ),
  );
}

const sampleTasks: TodoTask[] = [
  { id: 1, subject: "Inspect existing routes", status: "completed" },
  {
    id: 2,
    subject: "Implement todo reducer",
    activeForm: "implementing todo reducer",
    description: "Cover 4-state transitions and cycle checks.",
    status: "in_progress",
  },
  {
    id: 3,
    subject: "Add frontend panel",
    status: "pending",
    blockedBy: [2],
  },
];

describe("TodoPanel", () => {
  it("renders nothing when there are no visible tasks", async () => {
    await renderPanel({
      threadKey: "default:t1",
      tasks: [],
      counts: { total: 0, pending: 0, inProgress: 0, completed: 0 },
      executionState: "unfinished",
    });
    expect(container.querySelector(".todo-panel")).toBeNull();
  });

  it("expands unfinished tasks by default, stops spinning when waiting or interrupted, and renders static rows without description disclosure", async () => {
    await renderPanel(
      {
        threadKey: "default:t1",
        tasks: sampleTasks,
        counts: { total: 3, pending: 1, inProgress: 1, completed: 1 },
        executionState: "running",
      },
      "en",
    );

    const panel = container.querySelector(".todo-panel")!;
    expect(panel.textContent).toContain("In progress · 1/3");
    expect(panel.textContent).toContain("implementing todo reducer");
    expect(panel.textContent).toContain("Waiting on #2");
    expect(panel.querySelectorAll(".animate-grimoire-spin").length).toBe(2);

    // Waiting for confirmation stops spinner immediately.
    await renderPanel(
      {
        threadKey: "default:t1",
        tasks: sampleTasks,
        counts: { total: 3, pending: 1, inProgress: 1, completed: 1 },
        executionState: "waiting",
      },
      "zh",
    );
    expect(panel.textContent).toContain("等待确认 · 1/3");
    expect(panel.textContent).toContain("等待 #2");
    expect(panel.querySelectorAll(".animate-grimoire-spin").length).toBe(0);

    // Idle unfinished and interrupted states also stay static without spinners or resume buttons.
    await renderPanel(
      {
        threadKey: "default:t1",
        tasks: sampleTasks,
        counts: { total: 3, pending: 1, inProgress: 1, completed: 1 },
        executionState: "unfinished",
      },
      "zh",
    );
    expect(panel.textContent).toContain("未完成 · 1/3");
    expect(panel.querySelectorAll(".animate-grimoire-spin").length).toBe(0);

    await renderPanel(
      {
        threadKey: "default:t1",
        tasks: sampleTasks,
        counts: { total: 3, pending: 1, inProgress: 1, completed: 1 },
        executionState: "interrupted",
      },
      "zh",
    );
    expect(panel.textContent).toContain("已中断 · 1/3");
    expect(panel.querySelectorAll(".animate-grimoire-spin").length).toBe(0);

    // Rows stay static even when a task carries an internal description.
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.textContent).not.toContain(
      "Cover 4-state transitions and cycle checks.",
    );
  });

  it("auto-collapses to a single summary line once all tasks are completed and allows reopening", async () => {
    await renderPanel(
      {
        threadKey: "default:t2",
        tasks: [
          { id: 1, subject: "Step one", status: "completed" },
          { id: 2, subject: "Step two", status: "in_progress" },
        ],
        counts: { total: 2, pending: 0, inProgress: 1, completed: 1 },
        executionState: "running",
      },
      "zh",
    );
    expect(container.querySelector("ul")).not.toBeNull();

    await renderPanel(
      {
        threadKey: "default:t2",
        tasks: [
          { id: 1, subject: "Step one", status: "completed" },
          { id: 2, subject: "Step two", status: "completed" },
        ],
        counts: { total: 2, pending: 0, inProgress: 0, completed: 2 },
        executionState: "completed",
      },
      "zh",
    );
    expect(container.querySelector("ul")).toBeNull();
    expect(container.textContent).toContain("已完成 · 2/2");

    const toggle = container.querySelector<HTMLButtonElement>(
      ".todo-panel button[aria-expanded]",
    )!;
    await act(async () => toggle.click());
    expect(container.querySelector("ul")).not.toBeNull();
  });

  it("allows manually dismissing a completed task list and reappears when tasks change", async () => {
    const completedTasks: TodoTask[] = [
      { id: 1, subject: "Step one", status: "completed" },
      { id: 2, subject: "Step two", status: "completed" },
    ];
    await renderPanel(
      {
        threadKey: "default:t-dismiss",
        tasks: completedTasks,
        counts: { total: 2, pending: 0, inProgress: 0, completed: 2 },
        executionState: "completed",
      },
      "zh",
    );

    const dismissButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="关闭任务列表"]',
    )!;
    expect(dismissButton).not.toBeNull();

    await act(async () => dismissButton.click());
    expect(container.querySelector(".todo-panel")).toBeNull();

    // Switching to another thread and returning keeps the dismissed completed list hidden.
    await renderPanel(
      {
        threadKey: "default:t-other",
        tasks: [{ id: 1, subject: "Other task", status: "completed" }],
        counts: { total: 1, pending: 0, inProgress: 0, completed: 1 },
        executionState: "completed",
      },
      "en",
    );
    expect(
      container.querySelector('button[aria-label="Dismiss task list"]'),
    ).not.toBeNull();

    await renderPanel(
      {
        threadKey: "default:t-dismiss",
        tasks: completedTasks,
        counts: { total: 2, pending: 0, inProgress: 0, completed: 2 },
        executionState: "completed",
      },
      "zh",
    );
    expect(container.querySelector(".todo-panel")).toBeNull();

    // New unfinished work reopens the panel without a dismiss control.
    await renderPanel(
      {
        threadKey: "default:t-dismiss",
        tasks: [
          ...completedTasks,
          { id: 3, subject: "Next phase", status: "in_progress" },
        ],
        counts: { total: 3, pending: 0, inProgress: 1, completed: 2 },
        executionState: "running",
      },
      "zh",
    );
    expect(container.querySelector(".todo-panel")).not.toBeNull();
    expect(container.querySelector("ul")).not.toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(1);
  });

  it("auto-hides completed tasks on subsequent turns while keeping unfinished tasks visible", async () => {
    fixture.language = "zh";
    fixture.workspaceId = "default";
    fixture.workspaceApiMock.mockReset();
    fixture.workspaceApiMock.mockResolvedValue({
      tasks: [{ id: 1, subject: "Finish setup", status: "completed" }],
      nextId: 2,
    });
    fixture.extras = {
      metadata: { id: "thread-turns" },
      status: "idle",
      state: {
        messages: [
          { role: "user", content: "Set up project" },
          {
            role: "toolResult",
            toolName: TODO_TOOL_NAME,
            details: {
              action: "update",
              params: { id: 1, status: "completed" },
              tasks: [{ id: 1, subject: "Finish setup", status: "completed" }],
              nextId: 2,
            },
          },
          { role: "assistant", stopReason: "stop" },
        ],
        toolExecutions: {},
        compaction: { active: false },
        retry: { active: false, attempt: 0 },
        lastError: undefined,
      },
      hostUiRequests: [],
    };

    function HookHarness() {
      const todos = useThreadTodos();
      return <TodoPanel {...todos} />;
    }

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const rerender = () =>
      act(async () => {
        root!.render(
          <I18nProvider>
            <HookHarness />
          </I18nProvider>,
        );
      });

    await rerender();
    await act(async () => {});
    expect(container.querySelector(".todo-panel")).not.toBeNull();
    expect(container.textContent).toContain("已完成 · 1/1");

    // Next user turn hides the stale completed task list immediately.
    fixture.extras = {
      ...fixture.extras,
      status: "running",
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "user", content: "Explain this file" },
        ],
      },
    };
    await rerender();
    expect(container.querySelector(".todo-panel")).toBeNull();

    // Read-only list or unrelated codemode calls in the new turn do not resurrect it.
    fixture.workspaceApiMock.mockResolvedValueOnce({
      tasks: [{ id: 1, subject: "Finish setup", status: "completed" }],
      nextId: 2,
    });
    fixture.extras = {
      ...fixture.extras,
      status: "idle",
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          {
            role: "toolResult",
            toolName: TODO_TOOL_NAME,
            details: {
              action: "list",
              params: {},
              tasks: [{ id: 1, subject: "Finish setup", status: "completed" }],
              nextId: 2,
            },
          },
          { role: "toolResult", toolName: "codemode", details: {} },
          { role: "assistant", stopReason: "stop" },
        ],
      },
    };
    await rerender();
    await act(async () => {});
    expect(container.querySelector(".todo-panel")).toBeNull();

    // A codemode call that actually updates todos in the current turn shows the updated panel.
    fixture.workspaceApiMock.mockResolvedValue({
      tasks: [
        { id: 1, subject: "Codemode completed task", status: "completed" },
      ],
      nextId: 2,
    });
    fixture.extras = {
      ...fixture.extras,
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "toolResult", toolName: "codemode", details: {} },
        ],
      },
    };
    await rerender();
    await act(async () => {});
    expect(container.querySelector(".todo-panel")).not.toBeNull();
    expect(container.textContent).toContain("已完成 · 1/1");

    // A new todo mutation in a later turn shows the panel again.
    fixture.workspaceApiMock.mockResolvedValue({
      tasks: [{ id: 2, subject: "Second task", status: "in_progress" }],
      nextId: 3,
    });
    fixture.extras = {
      ...fixture.extras,
      status: "running",
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "user", content: "Start another task" },
          {
            role: "toolResult",
            toolName: TODO_TOOL_NAME,
            details: {
              action: "create",
              params: { subject: "Second task" },
              tasks: [{ id: 2, subject: "Second task", status: "in_progress" }],
              nextId: 3,
            },
          },
        ],
      },
    };
    await rerender();
    expect(container.querySelector(".todo-panel")).not.toBeNull();
    expect(container.textContent).toContain("Second task");

    // Unfinished tasks remain visible even after another user message.
    fixture.extras = {
      ...fixture.extras,
      status: "idle",
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "assistant", stopReason: "stop" },
          { role: "user", content: "Continue please" },
        ],
      },
    };
    await rerender();
    expect(container.querySelector(".todo-panel")).not.toBeNull();
    expect(container.textContent).toContain("未完成 · 0/1");

    // Cold-loading a thread whose earlier codemode tasks completed before a newer user turn stays hidden.
    fixture.workspaceApiMock.mockResolvedValueOnce({
      tasks: [{ id: 1, subject: "Old codemode task", status: "completed" }],
      nextId: 2,
    });
    fixture.extras = {
      metadata: { id: "thread-cold-stale" },
      status: "idle",
      state: {
        messages: [
          { role: "user", content: "Turn 1" },
          {
            role: "toolResult",
            toolName: TODO_TOOL_NAME,
            details: {
              action: "create",
              params: {},
              tasks: [
                { id: 1, subject: "Old codemode task", status: "pending" },
              ],
              nextId: 2,
            },
          },
          { role: "toolResult", toolName: "codemode", details: {} },
          { role: "assistant", stopReason: "stop" },
          { role: "user", content: "Turn 2" },
          { role: "assistant", stopReason: "stop" },
        ],
        toolExecutions: {},
        compaction: { active: false },
        retry: { active: false, attempt: 0 },
        lastError: undefined,
      },
      hostUiRequests: [],
    };
    await rerender();
    await act(async () => {});
    expect(container.querySelector(".todo-panel")).toBeNull();
  });

  it.each([
    {
      name: "unrelated calls",
      action: undefined,
      status: "ok",
      visible: false,
    },
    {
      name: "read-only todo calls",
      action: "list",
      status: "ok",
      visible: false,
    },
    {
      name: "failed mutations",
      action: "update",
      status: "error",
      visible: false,
    },
    {
      name: "successful mutations",
      action: "update",
      status: "ok",
      visible: true,
    },
  ])(
    "restores completed todo visibility from nested $name",
    async ({ action, status, visible }) => {
      fixture.workspaceApiMock.mockReset();
      const tasks: TodoTask[] = [
        { id: 1, subject: "Completed task", status: "completed" },
      ];
      fixture.workspaceApiMock.mockResolvedValue({ tasks, nextId: 2 });
      fixture.extras = {
        metadata: { id: "thread-restored" },
        status: "idle",
        state: {
          messages: [
            { role: "user", content: "Old request" },
            {
              role: "toolResult",
              toolName: TODO_TOOL_NAME,
              details: { action: "update", params: {}, tasks, nextId: 2 },
            },
            { role: "assistant", stopReason: "stop" },
            { role: "user", content: "Another request" },
            {
              role: "toolResult",
              toolName: "codemode",
              nestedCalls: {
                calls: [
                  {
                    id: "script/1",
                    name: action ? TODO_TOOL_NAME : "read",
                    arguments: action
                      ? { action, id: 1, status: "completed" }
                      : { path: "README.md" },
                    status,
                  },
                ],
                complete: true,
              },
            },
            { role: "assistant", stopReason: "stop" },
          ],
          toolExecutions: {},
          compaction: { active: false },
          retry: { active: false, attempt: 0 },
          lastError: undefined,
        },
        hostUiRequests: [],
      };
      function HookHarness() {
        return <TodoPanel {...useThreadTodos()} />;
      }
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      await act(async () => {
        root!.render(
          <I18nProvider>
            <HookHarness />
          </I18nProvider>,
        );
      });
      expect(Boolean(container.querySelector(".todo-panel"))).toBe(visible);
    },
  );

  it("syncs todo state via useThreadTodos across transcript updates, codemode sync, and thread switches", async () => {
    fixture.language = "zh";
    fixture.workspaceId = "default";
    fixture.workspaceApiMock.mockReset();
    // Keep initial backend fetch pending to verify instant transcript projection.
    fixture.workspaceApiMock.mockImplementation(() => new Promise(() => {}));
    fixture.extras = {
      metadata: { id: "thread-a" },
      status: "running",
      state: {
        messages: [
          {
            role: "toolResult",
            toolName: TODO_TOOL_NAME,
            details: {
              action: "create",
              params: {},
              tasks: [
                {
                  id: 1,
                  subject: "Check API",
                  status: "in_progress",
                  activeForm: "checking API",
                },
              ],
              nextId: 2,
            },
          },
        ],
        toolExecutions: {},
        compaction: { active: false },
        retry: { active: false, attempt: 0 },
        lastError: undefined,
      },
      hostUiRequests: [],
    };

    function HookHarness() {
      const todos = useThreadTodos();
      return <TodoPanel {...todos} />;
    }

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const rerender = () =>
      act(async () => {
        root!.render(
          <I18nProvider>
            <HookHarness />
          </I18nProvider>,
        );
      });

    await rerender();
    expect(container.textContent).toContain("checking API");
    expect(container.textContent).toContain("进行中 · 0/1");

    // Switching to an aborted run stops spinning and marks the list interrupted.
    fixture.extras = {
      ...fixture.extras,
      status: "idle",
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "assistant", stopReason: "aborted" },
        ],
      },
    };
    await rerender();
    expect(container.textContent).toContain("已中断 · 0/1");
    expect(container.querySelectorAll(".animate-grimoire-spin").length).toBe(0);

    expect(container.querySelector('[data-state="cancelled"]')).not.toBeNull();
    expect(container.querySelector(".lucide-triangle-alert")).toBeNull();

    fixture.extras = {
      ...fixture.extras,
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "assistant", stopReason: "error" },
        ],
      },
    };
    await rerender();
    expect(
      container.querySelector(
        '[data-state="interrupted"] .lucide-triangle-alert',
      ),
    ).not.toBeNull();

    fixture.extras = {
      ...fixture.extras,
      state: { ...fixture.extras.state, retry: { active: true, attempt: 1 } },
    };
    await rerender();
    expect(container.querySelector('[data-state="running"]')).not.toBeNull();
    expect(container.querySelector(".lucide-triangle-alert")).toBeNull();

    // Codemode sync returns backend tasks even without a direct todo toolResult.
    fixture.workspaceApiMock.mockResolvedValueOnce({
      tasks: [{ id: 1, subject: "Codemode synced", status: "pending" }],
      nextId: 2,
    });
    fixture.extras = {
      metadata: { id: "thread-b" },
      status: "idle",
      state: {
        messages: [{ role: "toolResult", toolName: "codemode", details: {} }],
        toolExecutions: {},
        compaction: { active: false },
        retry: { active: false, attempt: 0 },
        lastError: undefined,
      },
      hostUiRequests: [],
    };
    await rerender();
    await act(async () => {});
    expect(fixture.workspaceApiMock).toHaveBeenCalledWith(
      "default",
      "/pi/threads/thread-b/todos",
      expect.anything(),
    );
    expect(container.textContent).toContain("Codemode synced");

    // A later codemode turn on a thread with an earlier direct todo must keep
    // synced codemode state instead of reverting to stale transcript toolResult.
    fixture.workspaceApiMock.mockResolvedValueOnce({
      tasks: [{ id: 1, subject: "Check API", status: "completed" }],
      nextId: 2,
    });
    fixture.extras = {
      metadata: { id: "thread-c" },
      status: "idle",
      state: {
        messages: [
          {
            role: "toolResult",
            toolName: TODO_TOOL_NAME,
            details: {
              action: "create",
              params: {},
              tasks: [{ id: 1, subject: "Check API", status: "pending" }],
              nextId: 2,
            },
          },
          { role: "toolResult", toolName: "codemode", details: {} },
        ],
        toolExecutions: {},
        compaction: { active: false },
        retry: { active: false, attempt: 0 },
        lastError: undefined,
      },
      hostUiRequests: [],
    };
    await rerender();
    await act(async () => {});
    expect(container.textContent).toContain("已完成 · 1/1");

    fixture.workspaceApiMock.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    fixture.extras = {
      ...fixture.extras,
      state: {
        ...fixture.extras.state,
        messages: [
          ...fixture.extras.state.messages,
          { role: "toolResult", toolName: "codemode", details: {} },
        ],
      },
    };
    await rerender();
    expect(container.textContent).toContain("已完成 · 1/1");
  });

  it("renders localized todo labels in AssistantMessage activity groups", async () => {
    fixture.language = "zh";
    const status = { type: "complete", reason: "stop" } as const;
    const message = fromThreadMessageLike(
      {
        id: "m1",
        role: "assistant",
        createdAt: new Date(10_000),
        status,
        content: [
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: TODO_TOOL_NAME,
            args: {
              action: "create",
              tasks: [{ subject: "Step 1" }, { subject: "Step 2" }],
            },
            result: "Created #1\nCreated #2",
          },
          { type: "text", text: "Done." },
        ],
      },
      "m1",
      status,
    );

    function ActivityFixture() {
      const runtime = useExternalStoreRuntime({
        messages: [message],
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

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<ActivityFixture />));

    const summary = container.querySelector<HTMLElement>(
      ".tool-activity > summary",
    )!;
    await act(async () => summary.click());
    expect(container.textContent).toContain("创建 2 项任务");
  });
});
