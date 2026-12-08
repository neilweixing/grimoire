export type { Workspace } from "@grimoire/core";
export type WorkspaceChat = {
  id: string;
  title: string;
  workspaceId: string;
  updatedAt?: string;
  running?: boolean;
  completed?: boolean;
};
