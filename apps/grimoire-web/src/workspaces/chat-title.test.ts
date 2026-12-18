import { expect, it } from "vitest";
import { visibleChatTitle } from "./chat-title";

it("hides provisional placeholder titles until a real title exists", () => {
  expect(visibleChatTitle(undefined)).toBe("");
  expect(visibleChatTitle("")).toBe("");
  expect(visibleChatTitle("   ")).toBe("");
  expect(visibleChatTitle("New chat")).toBe("");
  expect(visibleChatTitle("新聊天")).toBe("");
  expect(visibleChatTitle("新对话")).toBe("");
  expect(visibleChatTitle("Investigate build failure")).toBe(
    "Investigate build failure",
  );
});
