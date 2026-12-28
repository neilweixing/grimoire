import { z } from "zod";

export const workspaceSchema = z.object({
  id: z.union([z.literal("default"), z.string().uuid()]),
  name: z.string().min(1).max(80),
  path: z.string().min(1),
  additionalPaths: z.array(z.string().min(1)).default([]),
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

export const workspaceGitFolderStatusSchema = z.object({
  folder: z.string().min(1),
  name: z.string().min(1),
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
export type WorkspaceGitFolderStatus = z.infer<
  typeof workspaceGitFolderStatusSchema
>;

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
  folders: z.array(workspaceGitFolderStatusSchema).default([]),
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

export const workspaceFileEntrySchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  type: z.enum(["directory", "file"]),
  size: z.number().int().nonnegative().nullable(),
});
export type WorkspaceFileEntry = z.infer<typeof workspaceFileEntrySchema>;

export const workspaceFileTreeSchema = z.object({
  folder: z.string().min(1),
  path: z.string(),
  entries: z.array(workspaceFileEntrySchema),
  truncated: z.boolean(),
});
export type WorkspaceFileTree = z.infer<typeof workspaceFileTreeSchema>;

export const workspaceFileSearchSchema = z.object({
  folder: z.string().min(1),
  query: z.string(),
  entries: z.array(workspaceFileEntrySchema),
  truncated: z.boolean(),
});
export type WorkspaceFileSearch = z.infer<typeof workspaceFileSearchSchema>;

export const workspaceFileKindSchema = z.enum([
  "text",
  "markdown",
  "image",
  "pdf",
  "binary",
]);
export type WorkspaceFileKind = z.infer<typeof workspaceFileKindSchema>;

export const workspaceFileContentSchema = z.object({
  folder: z.string().min(1),
  path: z.string().min(1),
  name: z.string().min(1),
  kind: workspaceFileKindSchema,
  mimeType: z.string().min(1),
  language: z.string().nullable(),
  size: z.number().int().nonnegative(),
  content: z.string().nullable(),
  tooLarge: z.boolean(),
  truncated: z.boolean(),
});
export type WorkspaceFileContent = z.infer<typeof workspaceFileContentSchema>;

export const catalogThreadSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  status: z.enum(["idle", "running", "failed"]),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messageCount: z.number().int().nonnegative(),
  sessionFile: z.string(),
  workspacePath: z.string().optional(),
  parentSessionPath: z.string().optional(),
});
export type CatalogThread = z.infer<typeof catalogThreadSchema>;

export const catalogWorkspaceSchema = z.object({
  id: z.string(),
  path: z.string(),
  threads: z.array(catalogThreadSchema),
});
export type CatalogWorkspace = z.infer<typeof catalogWorkspaceSchema>;

export const catalogSnapshotSchema = z.object({
  type: z.literal("snapshot"),
  version: z.number().int().positive(),
  workspaces: z.array(catalogWorkspaceSchema),
  threads: z.array(catalogThreadSchema),
});
export type CatalogSnapshotMessage = z.infer<typeof catalogSnapshotSchema>;

export const catalogEventSchema = z.discriminatedUnion("type", [
  catalogSnapshotSchema,
  z.object({
    type: z.literal("thread-upserted"),
    version: z.number().int().positive(),
    thread: catalogThreadSchema,
  }),
  z.object({
    type: z.literal("thread-removed"),
    version: z.number().int().positive(),
    workspaceId: z.string(),
    threadId: z.string(),
  }),
  z.object({
    type: z.literal("workspace-upserted"),
    version: z.number().int().positive(),
    workspace: z.object({ id: z.string(), path: z.string() }),
  }),
  z.object({
    type: z.literal("workspace-removed"),
    version: z.number().int().positive(),
    workspaceId: z.string(),
  }),
]);
export type CatalogEvent = z.infer<typeof catalogEventSchema>;
