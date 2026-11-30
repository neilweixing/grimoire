import { z } from "zod";

export const askUserInputSchema = z
  .object({
    question: z.string().trim().min(1).max(4000),
    options: z
      .array(z.string().trim().min(1).max(1000))
      .min(1)
      .max(8)
      // Strict provider schemas represent omitted optional fields as null.
      .nullish()
      .transform((options) => options ?? undefined),
  })
  .strict();
export type AskUserInput = z.infer<typeof askUserInputSchema>;
export const userAnswerSchema = z.string().trim().min(1).max(100_000);
export type AskUserResult = {
  status: "answered" | "dismissed";
  answer: string | null;
};

export function findUserQuestion(
  messages: readonly { role: string; content?: unknown }[],
  toolCallId?: string,
): AskUserInput | undefined {
  if (!toolCallId) return;
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content))
      continue;
    for (const part of message.content) {
      if (
        part?.type !== "toolCall" ||
        part.id !== toolCallId ||
        part.name !== "ask_user"
      )
        continue;
      const parsed = askUserInputSchema.safeParse(part.arguments);
      if (parsed.success) return parsed.data;
    }
  }
}
