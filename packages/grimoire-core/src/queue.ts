import { z } from "zod";

export const queueInsertResultSchema = z.object({
  status: z.enum(["interrupted", "queued", "empty", "failed"]),
  recovered: z
    .object({
      steering: z.array(z.string()),
      followUp: z.array(z.string()),
    })
    .optional(),
});
export type QueueInsertResult = z.infer<typeof queueInsertResultSchema>;
