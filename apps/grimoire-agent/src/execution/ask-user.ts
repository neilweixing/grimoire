import { Type } from "typebox";
import {
  askUserInputSchema,
  userAnswerSchema,
  type AskUserResult,
} from "@grimoire/core";
import type { HostedTool } from "./permissions.js";

export const askUserTool: HostedTool = {
  name: "ask_user",
  label: "Ask the user",
  // Native input requests must retain the model's own tool-call ID.
  exposure: "model-only",
  description:
    "Ask one question when you need the user's decision or missing information to continue. Call this tool directly, outside codemode scripts. Supply optional suggested options; the user can always write a custom answer. Use the user's language. Wait for the answer before continuing dependent work. This tool does not grant permission for file, shell, or external operations. If dismissed, do not invent an answer or repeat the question automatically.",
  constrainedSampling: { type: "json_schema", strict: "prefer" },
  // Keep execution and transcript-based question rendering on the same schema.
  prepareArguments: (args) => askUserInputSchema.parse(args),
  parameters: Type.Object(
    {
      question: Type.String({ minLength: 1, maxLength: 4000 }),
      options: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 1000 }), {
          minItems: 1,
          maxItems: 8,
          description: "Suggested answers. Omit for a free-text question.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  async execute(_id, args, signal, _update, ctx) {
    const { question } = askUserInputSchema.parse(args);
    signal?.throwIfAborted();
    if (!ctx.hasUI)
      throw new Error("User questions require an interactive UI.");
    const answer = await ctx.ui.input(question, undefined, { signal });
    signal?.throwIfAborted();
    const result: AskUserResult =
      answer === undefined
        ? { status: "dismissed", answer: null }
        : { status: "answered", answer: userAnswerSchema.parse(answer) };
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
      details: result,
    };
  },
};
