import { z } from "zod";

export const workspaceSchema = z.object({
  id: z.union([z.literal("default"), z.string().uuid()]),
  name: z.string().min(1).max(80),
  path: z.string().min(1),
});
export type Workspace = z.infer<typeof workspaceSchema>;
