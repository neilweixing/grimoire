import { z } from "zod";

export const workspaceSchema = z.object({
  id: z.union([z.literal("default"), z.string().uuid()]),
  name: z.string().min(1).max(80),
  path: z.string().min(1),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const workspaceGitSchema = z.object({ branch: z.string().nullable() });
export type WorkspaceGit = z.infer<typeof workspaceGitSchema>;

export const workspaceGitFileStatusSchema = z.enum([
  "modified",
  "added",
  "deleted",
  "renamed",
  "untracked",
  "unmerged",
]);
export type WorkspaceGitFileStatus = z.infer<
  typeof workspaceGitFileStatusSchema
>;

export const workspaceGitDiffScopeSchema = z.enum([
  "all",
  "staged",
  "unstaged",
]);
export type WorkspaceGitDiffScope = z.infer<typeof workspaceGitDiffScopeSchema>;

export const workspaceGitFileSchema = z.object({
  path: z.string().min(1),
  oldPath: z.string().min(1).optional(),
  status: workspaceGitFileStatusSchema,
  staged: z.boolean(),
  unstaged: z.boolean(),
  additions: z.number().int().nonnegative().nullable(),
  deletions: z.number().int().nonnegative().nullable(),
  binary: z.boolean(),
});
export type WorkspaceGitFile = z.infer<typeof workspaceGitFileSchema>;

export const workspaceGitStatusSchema = z.object({
  isRepo: z.boolean(),
  branch: z.string().nullable(),
  truncated: z.boolean(),
  summary: z.object({
    files: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
  files: z.array(workspaceGitFileSchema),
});
export type WorkspaceGitStatus = z.infer<typeof workspaceGitStatusSchema>;

export const workspaceGitDiffSchema = z.object({
  path: z.string().min(1),
  oldPath: z.string().min(1).optional(),
  status: workspaceGitFileStatusSchema,
  scope: workspaceGitDiffScopeSchema,
  patch: z.string(),
  binary: z.boolean(),
  tooLarge: z.boolean(),
  truncated: z.boolean(),
});
export type WorkspaceGitDiff = z.infer<typeof workspaceGitDiffSchema>;
