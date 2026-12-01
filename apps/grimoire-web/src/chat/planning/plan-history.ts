import type { PiAgentMessage } from "@assistant-ui/react-pi";
import { storedTaskPlanSchema, type TaskPlan } from "@grimoire/core";

/** Render accepted server snapshots, never draft arguments or rejected updates. */
export function planFromToolResult(result: unknown): TaskPlan | undefined {
  if (typeof result !== "string") return undefined;
  try {
    const parsed = storedTaskPlanSchema.safeParse(JSON.parse(result));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** A completed plan belongs in the dock only until the next user turn. */
export function showPlanInDock(
  plan: TaskPlan,
  messages: readonly PiAgentMessage[],
) {
  if (plan.status !== "completed") return true;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role === "user") return false;
    if (
      message.role !== "toolResult" ||
      message.toolName !== "update_plan" ||
      message.isError ||
      !Array.isArray(message.content)
    )
      continue;
    const snapshot = planFromToolResult(
      message.content
        .filter(
          (part) => part?.type === "text" && typeof part.text === "string",
        )
        .map((part) => part.text)
        .join(""),
    );
    if (
      snapshot?.id === plan.id &&
      snapshot.revision === plan.revision &&
      snapshot.status === "completed"
    )
      return true;
  }
  return false;
}
