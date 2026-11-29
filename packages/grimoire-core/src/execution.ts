import { z } from "zod";

export const permissionModeSchema = z.enum(["read-only", "workspace", "full"]);
export type PermissionMode = z.infer<typeof permissionModeSchema>;
export type ExecutionSettings = {
  mode: PermissionMode;
  workspace: string;
  executor: string;
  shellAvailable: boolean;
  fullAccessAvailable: boolean;
};
