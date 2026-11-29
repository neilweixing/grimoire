import { z } from "zod";
import { thinkingLevelSchema } from "./providers.js";
import { runMetricsSchema, type RunMetrics } from "./metrics.js";

export const chatPartSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().max(100_000) }),
  z.object({
    type: z.literal("tool-call"),
    toolCallId: z.string().max(200),
    toolName: z.string().max(200),
    args: z.record(z.string(), z.json()),
    result: z.unknown().optional(),
    isError: z.boolean().optional(),
  }),
]);
export type ChatPart = z.infer<typeof chatPartSchema>;

export const chatMessageSchema = z.object({
  id: z.string().max(200),
  role: z.enum(["user", "assistant"]),
  content: z.array(chatPartSchema).max(200),
  status: z
    .enum(["complete", "running", "cancelled", "error"])
    .default("complete"),
  error: z.string().optional(),
  metrics: runMetricsSchema.optional(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export const chatRequestSchema = z
  .object({
    messages: z.array(chatMessageSchema).min(1).max(200),
    thinkingLevel: thinkingLevelSchema.default("off"),
  })
  .refine((value) => {
    const last = value.messages.at(-1);
    return (
      last?.role === "user" &&
      last.content.some((p) => p.type === "text" && p.text.trim())
    );
  }, "最后一条消息必须是非空的用户消息");

export const conversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.number(),
  messages: z.array(chatMessageSchema),
});
export type Conversation = z.infer<typeof conversationSchema>;
export const conversationsSchema = z.array(conversationSchema);

export type AgentStreamEvent =
  | { type: "metrics"; metrics: RunMetrics }
  | { type: "text-delta"; delta: string }
  | {
      type: "tool-start";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool-result";
      toolCallId: string;
      result: unknown;
      isError: boolean;
    }
  | { type: "error"; message: string }
  | { type: "done" };

export async function* readAgentStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<AgentStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice(6))
          .join("\n");
        if (!data) continue;
        const event = JSON.parse(data) as AgentStreamEvent;
        yield event;
        if (event.type === "done") return;
      }
      if (done) throw new Error("STREAM_INTERRUPTED");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
