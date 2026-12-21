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

async function fixture(text = `${reference} Explain the schema`) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const onNew = vi.fn(async (_message: AppendMessage) => {});
  const messages: ThreadMessage[] = [];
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
              <ComposerSkillInput disabled={false} placeholder="Task" />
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
  const edit = (value: string, composing = false) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(
        new InputEvent("input", { bubbles: true, isComposing: composing }),
      );
    });
  return {
    container,
    input,
    runtime,
    onNew,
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
