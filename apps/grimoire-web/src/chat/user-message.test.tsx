// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  AssistantRuntimeProvider,
  fromThreadMessageLike,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { formatSkillReference } from "@grimoire/core";
import { writeClipboardText } from "../desktop/clipboard";
import { I18nProvider } from "../i18n/i18n";
import { UserMessage } from "./thread";

const fixture = vi.hoisted(() => ({ messages: [] as unknown[] }));
vi.mock("@assistant-ui/react-pi", async (original) => ({
  ...(await original<typeof import("@assistant-ui/react-pi")>()),
  usePiRuntimeExtras: () => ({ state: { messages: fixture.messages } }),
}));
vi.mock("../desktop/clipboard", () => ({
  writeClipboardText: vi.fn(async () => {}),
}));
const reference = formatSkillReference({
  name: "grill-me",
  filePath: "/private/skills/grill-me/SKILL.md",
});
const instructions =
  "Hidden instructions\n</skill>\n\nMore hidden instructions";
const block = `<skill name="grill-me" location="/private/skills/grill-me/SKILL.md">\n${instructions}\n</skill>`;

it.each([
  {
    original: `${reference} qqq`,
    expanded: `${block}\n\nqqq`,
    query: "qqq",
    details: true,
  },
  {
    original: "/skill:grill-me qqq",
    expanded: `${block}\n\nqqq`,
    query: "qqq",
    details: true,
  },
  {
    original: "$grill-me qqq",
    expanded: `${block}\n\nqqq`,
    query: "qqq",
    details: true,
  },
  {
    original: undefined,
    expanded:
      '<skill name="grill-me" location="/private/SKILL.md">\nLegacy instructions\n</skill>\n\nqqq',
    query: "qqq",
    details: true,
  },
  {
    original: `${reference} qqq`,
    expanded: undefined,
    query: "qqq",
    details: false,
  },
  { original: "/skill:grill-me", expanded: block, query: "", details: true },
])(
  "presents Skill selections inline without changing copy text: $original",
  async ({ original, expanded, query, details }) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const content = original ?? expanded!;
    const message = fromThreadMessageLike(
      {
        id: "user",
        role: "user",
        createdAt: new Date(1000),
        content: [{ type: "text", text: content }],
      },
      "user",
      { type: "complete", reason: "stop" },
    );
    fixture.messages =
      original && expanded
        ? [
            {
              role: "user",
              timestamp: 1000,
              content: original,
              originalText: original,
              expandedContent: expanded,
            },
          ]
        : [];
    function Fixture() {
      const runtime = useExternalStoreRuntime({
        messages: [message],
        onNew: async () => {},
      });
      return (
        <I18nProvider>
          <AssistantRuntimeProvider runtime={runtime}>
            <ThreadPrimitive.Root>
              <ThreadPrimitive.Messages
                components={{ UserMessage, AssistantMessage: () => null }}
              />
            </ThreadPrimitive.Root>
          </AssistantRuntimeProvider>
        </I18nProvider>
      );
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<Fixture />));
      const bubble = container.querySelector(".user-content")!;
      expect(bubble.textContent).toBe(`grill-me${query ? ` ${query}` : ""}`);
      expect(bubble.textContent).not.toContain("/skill:");
      expect(bubble.textContent).not.toContain("/private/");
      expect(bubble.querySelector("svg")).not.toBeNull();
      const disclosure =
        bubble.querySelector<HTMLButtonElement>(".skill-invocation");
      expect(Boolean(disclosure)).toBe(details);
      if (disclosure) {
        expect(disclosure.getAttribute("aria-expanded")).toBe("false");
        expect(bubble.querySelector("pre")).toBeNull();
        await act(async () => disclosure.click());
        expect(disclosure.getAttribute("aria-expanded")).toBe("true");
        expect(bubble.querySelector("pre")?.textContent).toBe(
          original ? instructions : "Legacy instructions",
        );
        await act(async () => disclosure.click());
        expect(bubble.querySelector("pre")).toBeNull();
      }
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(".user-message-actions button")!
          .click(),
      );
      expect(writeClipboardText).toHaveBeenLastCalledWith(
        original ?? "/skill:grill-me qqq",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
      fixture.messages = [];
      vi.clearAllMocks();
    }
  },
);
