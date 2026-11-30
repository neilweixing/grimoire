import { describe, expect, it } from "vitest";
import {
  splitAssistantActivity,
  groupAssistantActivity,
} from "../apps/grimoire-web/src/chat/assistant-activity";

type Part = Parameters<typeof splitAssistantActivity>[0][number];
const text = (text: string, parentId?: string): Part => ({
  type: "text",
  text,
  parentId,
  status: { type: "complete" },
});
const reasoning = (text = "Reasoning"): Part => ({
  type: "reasoning",
  text,
  status: { type: "complete" },
});
const tool = (id: string, parentId = id, extra: object = {}): Part => ({
  type: "tool-call",
  toolCallId: id,
  toolName: "read",
  args: {},
  argsText: "{}",
  parentId,
  result: "ok",
  status: { type: "complete" },
  ...extra,
});
const running = { type: "running" } as const;

describe("assistant activity presentation", () => {
  it("selects only the latest tool description for shimmer during model waits", () => {
    const parts = [
      text("Inspect"),
      tool("one"),
      text("Verify next"),
      tool("two"),
      reasoning(),
    ];
    expect(splitAssistantActivity(parts, running).shimmerTool).toBe(3);
    expect(splitAssistantActivity(parts).shimmerTool).toBeUndefined();
    expect(
      splitAssistantActivity(parts, { type: "incomplete", reason: "cancelled" })
        .shimmerTool,
    ).toBeUndefined();
    expect(
      splitAssistantActivity([text("First step"), reasoning()], running)
        .shimmerTool,
    ).toBeUndefined();
    expect(
      splitAssistantActivity(
        [
          text("Inspect"),
          tool("live", "step", { result: undefined, status: running }),
        ],
        running,
      ).shimmerTool,
    ).toBe(1);
    expect(
      splitAssistantActivity(
        [
          tool("approval", "step", {
            result: undefined,
            status: { type: "requires-action", reason: "interrupt" },
          }),
        ],
        running,
      ).shimmerTool,
    ).toBeUndefined();
  });
  it("collects tools and progress without exposing reasoning or losing the final answer", () => {
    const parts = [
      text("I'll inspect the project", "step-1"),
      reasoning(),
      tool("one", "step-1"),
      text("Checking another file", "step-2"),
      tool("two", "step-2"),
      reasoning("Summarizing"),
      text("The final answer", "step-3"),
    ];
    const view = splitAssistantActivity(parts);
    expect(view.activity).toEqual([0, 2, 3, 4]);
    expect(view.answer).toEqual([6]);
    expect(view.toolCount).toBe(2);
    expect(view.hasAnswer).toBe(true);
  });

  it("retains all text in a tool-calling step inside activity, including trailing text", () => {
    const view = splitAssistantActivity([
      tool("one", "step-1"),
      text("Tool commentary", "step-1"),
      text("Answer", "step-2"),
    ]);
    expect(view.activity).toEqual([0, 1]);
    expect(view.answer).toEqual([2]);
  });

  it("falls back to order when imported messages have no step identities", () => {
    const view = splitAssistantActivity([
      text("Progress"),
      tool("one"),
      text("Answer"),
    ]);
    expect(view.activity).toEqual([0, 1]);
    expect(view.answer).toEqual([2]);
  });

  it("deduplicates the same call identity but keeps distinct calls to the same tool", () => {
    const view = splitAssistantActivity([
      tool("one", "step", { result: undefined, status: { type: "running" } }),
      tool("one", "step"),
      tool("two", "step"),
    ]);
    expect(view.toolCount).toBe(2);
    expect(view.activity).toEqual([1, 2]);
    expect(view.phase).toBe("settled");
  });

  it("does not hide ordinary answers when there are no tools", () => {
    const view = splitAssistantActivity([text("One"), text("Two")]);
    expect(view.activity).toEqual([]);
    expect(view.answer).toEqual([0, 1]);
  });

  it("omits reasoning from both progress and final answers", () => {
    const view = splitAssistantActivity([reasoning(), text("Answer")]);
    expect(view.activity).toEqual([]);
    expect(view.answer).toEqual([1]);
    expect(view.toolCount).toBe(0);
  });

  it("groups consecutive calls across hidden reasoning while preserving progress order", () => {
    const parts = [
      text("Inspect"),
      tool("one"),
      reasoning(),
      tool("two"),
      text("Verify"),
      tool("three"),
      text("Answer"),
    ];
    const view = splitAssistantActivity(parts);
    expect(groupAssistantActivity(parts, view.activity)).toEqual([
      { type: "text", index: 0 },
      { type: "tools", indices: [1, 3] },
      { type: "text", index: 4 },
      { type: "tools", indices: [5] },
    ]);
  });

  it("keeps current calls out of completed groups and ignores empty progress", () => {
    const parts = [
      tool("one"),
      text("  "),
      tool("two", "step", { result: undefined, status: running }),
    ];
    const view = splitAssistantActivity(parts, running);
    const history = view.activity.filter(
      (index) => !view.currentTools.includes(index),
    );
    expect(groupAssistantActivity(parts, history)).toEqual([
      { type: "tools", indices: [0] },
    ]);
  });

  it("tracks thinking, tool work, answer streaming and completion", () => {
    expect(splitAssistantActivity([reasoning()], running).phase).toBe(
      "thinking",
    );
    expect(
      splitAssistantActivity(
        [
          tool("one", "step", {
            result: undefined,
            status: { type: "running" },
          }),
        ],
        running,
      ).phase,
    ).toBe("tools");
    expect(
      splitAssistantActivity(
        [tool("one"), text("Streamed answer", "final")],
        running,
      ).phase,
    ).toBe("answering");
    expect(splitAssistantActivity([tool("one"), text("Answer")]).phase).toBe(
      "settled",
    );
  });

  it("keeps approval waiting visible even when another parallel tool is running", () => {
    const view = splitAssistantActivity(
      [
        tool("one", "step", {
          result: undefined,
          status: { type: "requires-action", reason: "interrupt" },
        }),
        tool("two", "step", { result: undefined, status: { type: "running" } }),
      ],
      running,
    );
    expect(view.phase).toBe("waiting");
    expect(view.currentTools).toEqual([0]);
  });

  it("keeps the current operation visible through streaming commentary and parallel calls", () => {
    const view = splitAssistantActivity(
      [
        tool("finished"),
        tool("one", "step", { result: undefined, status: running }),
        tool("two", "step", { result: undefined, status: running }),
        text("Still checking", "progress"),
      ],
      running,
    );
    expect(view.phase).toBe("tools");
    expect(view.currentTools).toEqual([1, 2]);
  });

  it("stops showing a tool as current after completion, cancellation or recovery", () => {
    const parts = [tool("one", "step", { result: undefined, status: running })];
    expect(splitAssistantActivity(parts).currentTools).toEqual([]);
    expect(
      splitAssistantActivity(parts, { type: "incomplete", reason: "cancelled" })
        .currentTools,
    ).toEqual([]);
    expect(
      splitAssistantActivity([parts[0]!, tool("one")], running).currentTools,
    ).toEqual([]);
    expect(splitAssistantActivity([tool("one")], running).phase).toBe(
      "thinking",
    );
    expect(
      splitAssistantActivity([tool("one"), text("Answer", "final")], running)
        .currentTools,
    ).toEqual([]);
  });

  it("preserves error and cancellation state even when the trace is collapsed", () => {
    expect(
      splitAssistantActivity([tool("one", "step", { isError: true })])
        .hasErrors,
    ).toBe(true);
    expect(
      splitAssistantActivity([tool("one")], {
        type: "incomplete",
        reason: "cancelled",
      }).hasErrors,
    ).toBe(true);
  });

  it("preserves images, sources and data parts outside execution details", () => {
    const parts = [
      tool("one"),
      {
        type: "image",
        image: "https://example.com/image.png",
        status: { type: "complete" },
      },
      { type: "data", name: "fixture", data: {}, status: { type: "complete" } },
    ] as Part[];
    expect(splitAssistantActivity(parts).answer).toEqual([1, 2]);
  });
});
