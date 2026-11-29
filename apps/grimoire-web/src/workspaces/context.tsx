import { createContext, useContext } from "react";
import type { Workspace } from "@grimoire/core";

export const WorkspaceContext = createContext<Workspace>({
  id: "default",
  name: "Grimoire",
  path: "",
});
export const useWorkspace = () => useContext(WorkspaceContext);
