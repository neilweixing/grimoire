import { expect, it } from "vitest";
import { searchComposerCommands } from "./command-search";

const commands = [
  { id: "compact", keywords: ["compress context", "压缩上下文"] },
  { id: "clone", keywords: ["copy chat", "复制聊天"] },
  { id: "new", keywords: ["create chat", "新聊天"] },
];

it.each(["c", "CMP", "压缩", "上下文", "压文", "compress context"])(
  "ranks compact first for %s independently of the display language",
  (query) =>
    expect(searchComposerCommands(commands, query)[0]?.id).toBe("compact"),
);

it("keeps a direct command match ahead of another command's alias", () => {
  expect(searchComposerCommands(commands, "clone").map(({ id }) => id)).toEqual(
    ["clone"],
  );
  expect(searchComposerCommands(commands, "不存在")).toEqual([]);
});
