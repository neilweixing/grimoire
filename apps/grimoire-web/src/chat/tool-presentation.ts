export function formatTodoId(id: unknown): string | undefined {
  if (typeof id === "number" && Number.isFinite(id)) return `#${id}`;
  if (typeof id === "string" && id.trim()) return `#${id.trim()}`;
  return undefined;
}

export function presentToolInput(
  toolName: string,
  args: Record<string, unknown>,
) {
  const shell =
    ["bash", "shell", "powershell"].includes(toolName) &&
    typeof args.command === "string";
  const target =
    toolName === "grep" || toolName === "find"
      ? [args.pattern, args.path, args.glob].find(
          (value): value is string =>
            typeof value === "string" && value.length > 0,
        )
      : [
          args.path,
          args.file_path,
          args.url,
          args.query,
          args.pattern,
          args.subject,
        ].find(
          (value): value is string =>
            typeof value === "string" && value.length > 0,
        );
  const todoId = formatTodoId(args.id);
  const todoSummary =
    toolName === "todo" && typeof args.action === "string"
      ? args.action === "create" && Array.isArray(args.tasks)
        ? `todo · create (${args.tasks.length})`
        : todoId
          ? `todo · ${args.action} ${todoId}`
          : target
            ? `todo · ${args.action} · ${target}`
            : `todo · ${args.action}`
      : undefined;
  const command = shell ? (args.command as string) : undefined;
  const extraArgs = Object.fromEntries(
    Object.entries(args).filter(([key]) => key !== "command"),
  );
  return {
    shell,
    summary:
      command ?? todoSummary ?? (target ? `${toolName} · ${target}` : toolName),
    input:
      command !== undefined
        ? `$ ${command}${Object.keys(extraArgs).length ? `\n\n${JSON.stringify(extraArgs, null, 2)}` : ""}`
        : JSON.stringify(args, null, 2),
  };
}

export function formatToolOutput(result: unknown): string {
  return typeof result === "string"
    ? result
    : (JSON.stringify(result, null, 2) ?? "");
}

export function toolActivityKind(toolName: string) {
  if (["bash", "shell", "powershell"].includes(toolName)) return "command";
  if (["read", "ls", "grep", "find", "inspect_dataset"].includes(toolName))
    return "read";
  if (["write", "edit"].includes(toolName)) return "edit";
  if (
    [
      "browser_navigate",
      "browser_snapshot",
      "browser_click",
      "browser_type",
    ].includes(toolName)
  )
    return "browser";
  return "tool";
}

export function summarizeToolActivity(
  toolName: string,
  args: Record<string, unknown>,
): {
  kind: ReturnType<typeof toolActivityKind> | "skill";
  target?: string;
} {
  const kind = toolActivityKind(toolName);
  if (toolName === "ask_user") {
    return {
      kind,
      ...(typeof args.question === "string" ? { target: args.question } : {}),
    };
  }
  if (kind === "command") {
    return {
      kind,
      ...(typeof args.command === "string" && args.command.trim()
        ? { target: args.command.trim() }
        : {}),
    };
  }
  if (toolName === "grep" || toolName === "find") {
    const pattern =
      typeof args.pattern === "string" && args.pattern.trim()
        ? args.pattern.trim()
        : undefined;
    const path = typeof args.path === "string" ? args.path : undefined;
    const segment = path
      ? path.split(/[\\/]/).filter(Boolean).at(-1)
      : undefined;
    const target =
      pattern && segment ? `${pattern} · ${segment}` : (pattern ?? segment);
    return { kind, ...(target ? { target } : {}) };
  }
  const path = typeof args.path === "string" ? args.path : args.file_path;
  if (typeof path === "string" && (kind === "read" || kind === "edit")) {
    const segments = path.split(/[\\/]/).filter(Boolean);
    if (toolName === "read" && segments.at(-1)?.toLowerCase() === "skill.md")
      return { kind: "skill", target: segments.at(-2) };
    return { kind, target: segments.at(-1) };
  }
  if (kind === "browser" && typeof args.url === "string") {
    try {
      const url = new URL(args.url);
      return { kind, target: `${url.host}${url.pathname}` };
    } catch {
      return { kind };
    }
  }
  return { kind, ...(kind === "tool" ? { target: toolName } : {}) };
}
