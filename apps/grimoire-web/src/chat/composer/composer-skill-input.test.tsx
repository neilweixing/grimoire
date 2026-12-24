// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessage,
} from "@assistant-ui/react";
import { formatSkillReference } from "@grimoire/core";
import { I18nProvider } from "../../i18n/i18n";
import { ComposerSkillInput } from "./composer-skill-input";

const skill = {
  name: "grill-me",
  filePath: "/very/long/skills/grill-me/SKILL.md",
};
const reference = formatSkillReference(skill);
vi.mock("./composer-skills", () => ({
  useComposerSkills: () => ({
    skills: [],
    pending: false,
    error: false,
    reload: async () => {},
  }),
}));

async function fixture(
  text = `${reference} Explain the schema`,
  unavailable?: string,
) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const onNew = vi.fn(async (_message: AppendMessage) => {});
  const onCommand = vi.fn();
  const messages: ThreadMessage[] = [];
  const commands = [
    {
      id: "compact",
      label: "压缩",
      description: "压缩此聊天的上下文（已使用 48%）",
      keywords: ["压缩上下文", "compress", "compact context"],
      icon: null,
      unavailable,
    },
  ];
  let runtime!: ReturnType<typeof useExternalStoreRuntime>;
  function Fixture() {
    runtime = useExternalStoreRuntime({ messages, onNew });
    return (
      <I18nProvider>
        <AssistantRuntimeProvider runtime={runtime}>
          <ComposerPrimitive.TriggerPopoverRoot>
            <ComposerPrimitive.Root
              onSubmit={(event) => {
                event.preventDefault();
                runtime.thread.composer.send();
              }}
            >
              <ComposerSkillInput
                disabled={false}
                placeholder="Task"
                commands={commands}
                onCommand={onCommand}
              />
            </ComposerPrimitive.Root>
          </ComposerPrimitive.TriggerPopoverRoot>
        </AssistantRuntimeProvider>
      </I18nProvider>
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Fixture />));
  await act(async () => runtime.thread.composer.setText(text));
  const input = container.querySelector("textarea")!;
  const edit = (value: string, composing = false, caret = value.length) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.setSelectionRange(caret, caret);
      input.dispatchEvent(
        new InputEvent("input", { bubbles: true, isComposing: composing }),
      );
    });
  return {
    container,
    input,
    runtime,
    onNew,
    onCommand,
    edit,
    close: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

it("shows only a compact Skill name while editing keeps its exact path binding", async () => {
  const current = await fixture();
  try {
    expect(current.input.value).toBe("Explain the schema");
    expect(current.container.textContent).toContain("grill-me");
    expect(current.container.textContent).not.toContain(skill.filePath);
    expect(
      current.container.querySelector(`[title="${skill.filePath}"]`),
    ).not.toBeNull();
    await current.edit("Explain\n  the updated schema");
    expect(current.runtime.thread.composer.getState().text).toBe(
      `${reference} Explain\n  the updated schema`,
    );
    expect(current.input.value).toBe("Explain\n  the updated schema");
    await act(async () =>
      current.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    expect(current.onNew).toHaveBeenCalledOnce();
    expect(current.onNew.mock.calls[0]![0].content).toEqual([
      { type: "text", text: `${reference} Explain\n  the updated schema` },
    ]);
  } finally {
    await current.close();
  }
});

it("removes the Skill with its button without deleting task text", async () => {
  const current = await fixture();
  try {
    await act(async () =>
      current.container
        .querySelector<HTMLButtonElement>("button[aria-label*='grill-me']")!
        .click(),
    );
    expect(current.runtime.thread.composer.getState().text).toBe(
      "Explain the schema",
    );
    expect(current.input.value).toBe("Explain the schema");
    expect(current.container.textContent).not.toContain("grill-me");
  } finally {
    await current.close();
  }
});

it("keeps the binding through IME input and removes it with Backspace at the body start", async () => {
  const current = await fixture();
  try {
    await act(async () =>
      current.input.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      ),
    );
    await current.edit("分析", true);
    await act(async () => {
      current.input.setSelectionRange(0, 0);
      current.input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Backspace",
          bubbles: true,
          isComposing: true,
        }),
      );
    });
    expect(current.runtime.thread.composer.getState().text).toBe(
      `${reference} 分析`,
    );
    await act(async () =>
      current.input.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "分析" }),
      ),
    );
    expect(current.runtime.thread.composer.getState().text).toBe(
      `${reference} 分析`,
    );
    await act(async () => {
      current.input.setSelectionRange(0, 0);
      current.input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
      );
    });
    expect(current.runtime.thread.composer.getState().text).toBe("分析");
  } finally {
    await current.close();
  }
});

it("enables scrolling only when the textarea content overflows its capped height", async () => {
  const current = await fixture();
  try {
    let scrollHeight = 100;
    const clientHeight = 154;
    Object.defineProperty(current.input, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    });
    Object.defineProperty(current.input, "clientHeight", {
      configurable: true,
      get: () => clientHeight,
    });
    await act(async () =>
      current.input.dispatchEvent(new Event("scroll", { bubbles: true })),
    );
    expect(current.input.style.overflowY).toBe("hidden");
    scrollHeight = 300;
    await act(async () =>
      current.input.dispatchEvent(new Event("scroll", { bubbles: true })),
    );
    expect(current.input.style.overflowY).toBe("auto");
    scrollHeight = 100;
    await act(async () =>
      current.input.dispatchEvent(new Event("scroll", { bubbles: true })),
    );
    expect(current.input.style.overflowY).toBe("hidden");
  } finally {
    await current.close();
  }
});

it("recreates a chip when a bound reference is pasted or restored into the draft", async () => {
  const current = await fixture("Ordinary text");
  try {
    await current.edit(`${reference} Pasted task`);
    expect(current.input.value).toBe("Pasted task");
    expect(current.runtime.thread.composer.getState().text).toBe(
      `${reference} Pasted task`,
    );
    await current.edit("");
    expect(current.runtime.thread.composer.getState().text).toBe(reference);
    expect(current.container.textContent).toContain("grill-me");
    expect(current.onNew).not.toHaveBeenCalled();
  } finally {
    await current.close();
  }
});

it.each(["/", "/c", "/压缩", "/compact context", "/cmp ctx"])(
  "runs the highlighted command for %s without sending chat",
  async (query) => {
    const current = await fixture("");
    try {
      await current.edit(query);
      const option = current.container.querySelector(
        '[role="option"][data-highlighted]',
      );
      expect(option?.textContent).toContain("压缩此聊天的上下文（已使用 48%）");
      await act(async () =>
        current.input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      expect(current.onCommand).toHaveBeenCalledExactlyOnceWith("compact");
      expect(current.input.value).toBe("");
      expect(current.onNew).not.toHaveBeenCalled();
    } finally {
      await current.close();
    }
  },
);

it("does not execute or remove a disabled command on Enter", async () => {
  const current = await fixture("", "Wait for the current task");
  try {
    await current.edit("/c");
    const option =
      current.container.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option?.disabled).toBe(true);
    await act(async () =>
      current.input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(current.onCommand).not.toHaveBeenCalled();
    expect(current.onNew).not.toHaveBeenCalled();
    expect(current.input.value).toBe("/c");
  } finally {
    await current.close();
  }
});

it.each([
  ["压缩", 0],
  ["Keep the draft", 0],
  ["Keep the draft", 5],
  ["Keep the draft", 14],
] as const)(
  "treats slash as text in the existing draft %s at %i",
  async (draft, position) => {
    const current = await fixture(draft);
    try {
      const edited = `${draft.slice(0, position)}/${draft.slice(position)}`;
      await current.edit(edited, false, position + 1);
      expect(current.container.querySelector('[role="listbox"]')).toBeNull();
      expect(current.input.value).toBe(edited);
      await act(async () =>
        current.input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      expect(current.onCommand).not.toHaveBeenCalled();
      expect(current.onNew.mock.calls[0]?.[0].content).toEqual([
        { type: "text", text: edited },
      ]);
    } finally {
      await current.close();
    }
  },
);

it("dismisses the menu when a slash-prefixed draft no longer matches a command", async () => {
  const current = await fixture("");
  try {
    await current.edit("/compact ");
    expect(current.container.querySelector('[role="option"]')).not.toBeNull();
    await current.edit("/compact please keep this draft");
    expect(current.container.querySelector('[role="listbox"]')).toBeNull();
    expect(current.input.value).toBe("/compact please keep this draft");
    expect(current.onCommand).not.toHaveBeenCalled();
  } finally {
    await current.close();
  }
});

it("runs a clicked command when the draft contains only the command query", async () => {
  const current = await fixture("");
  try {
    await current.edit("/c");
    const option =
      current.container.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option).not.toBeNull();
    await act(async () => option!.click());
    expect(current.onCommand).toHaveBeenCalledExactlyOnceWith("compact");
    expect(current.input.value).toBe("");
    expect(current.onNew).not.toHaveBeenCalled();
  } finally {
    await current.close();
  }
});

it("defers Chinese command selection until IME composition ends", async () => {
  const current = await fixture("");
  try {
    await current.edit("/");
    await act(async () =>
      current.input.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      ),
    );
    await current.edit("/压缩", true);
    await act(async () =>
      current.input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(current.onCommand).not.toHaveBeenCalled();
    expect(current.onNew).not.toHaveBeenCalled();
    await act(async () =>
      current.input.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "压缩" }),
      ),
    );
    expect(
      current.container.querySelector('[role="option"][data-highlighted]'),
    ).not.toBeNull();
    await act(async () =>
      current.input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(current.onCommand).toHaveBeenCalledExactlyOnceWith("compact");
    expect(current.onNew).not.toHaveBeenCalled();
  } finally {
    await current.close();
  }
});
