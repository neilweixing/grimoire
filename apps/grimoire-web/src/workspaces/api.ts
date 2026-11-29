import { api } from "../shared/api/api";

export function workspaceApi<T>(id: string, path: string, init?: RequestInit) {
  return api<T>(path, {
    ...init,
    headers: { ...init?.headers, "X-Grimoire-Workspace": id },
  });
}
