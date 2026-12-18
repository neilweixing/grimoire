const provisionalTitles = new Set(["New chat", "新聊天", "新对话"]);

/** Hide Pi's provisional placeholder until a chat has a real title. */
export function visibleChatTitle(title: string | undefined): string {
  const value = title?.trim() ?? "";
  return provisionalTitles.has(value) ? "" : value;
}
