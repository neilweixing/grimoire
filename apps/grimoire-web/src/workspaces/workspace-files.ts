import { useEffect, useState } from "react";
import {
  workspaceFileContentSchema,
  workspaceFileSearchSchema,
  workspaceFileTreeSchema,
  type WorkspaceFileContent,
  type WorkspaceFileSearch,
  type WorkspaceFileTree,
} from "@grimoire/core";
import { api } from "../shared/api/api";

export async function fetchWorkspaceFileTree(
  workspaceId: string,
  path: string,
  folder?: string | null,
  signal?: AbortSignal,
): Promise<WorkspaceFileTree> {
  const query = new URLSearchParams();
  if (path) query.set("path", path);
  if (folder) query.set("folder", folder);
  const suffix = query.toString();
  const raw = await api(
    `/pi/workspaces/${encodeURIComponent(workspaceId)}/files/tree${suffix ? `?${suffix}` : ""}`,
    { signal },
  );
  return workspaceFileTreeSchema.parse(raw);
}

export async function fetchWorkspaceFileSearch(
  workspaceId: string,
  q: string,
  folder?: string | null,
  signal?: AbortSignal,
): Promise<WorkspaceFileSearch> {
  const query = new URLSearchParams({ q });
  if (folder) query.set("folder", folder);
  const raw = await api(
    `/pi/workspaces/${encodeURIComponent(workspaceId)}/files/search?${query.toString()}`,
    { signal },
  );
  return workspaceFileSearchSchema.parse(raw);
}

export async function fetchWorkspaceFileContent(
  workspaceId: string,
  filePath: string,
  folder?: string | null,
  signal?: AbortSignal,
): Promise<WorkspaceFileContent> {
  const query = new URLSearchParams({ path: filePath });
  if (folder) query.set("folder", folder);
  const raw = await api(
    `/pi/workspaces/${encodeURIComponent(workspaceId)}/files/content?${query.toString()}`,
    { signal },
  );
  return workspaceFileContentSchema.parse(raw);
}

export function buildWorkspaceRawFileUrl(
  workspaceId: string,
  filePath: string,
  folder?: string | null,
  revision?: number,
): string {
  const query = new URLSearchParams({ path: filePath });
  if (folder) query.set("folder", folder);
  if (revision !== undefined) query.set("rev", String(revision));
  return `/api/pi/workspaces/${encodeURIComponent(workspaceId)}/files/raw?${query.toString()}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function useWorkspaceFileContent(
  workspaceId: string,
  filePath: string | null,
  folder: string | null,
  revision: number,
) {
  const [state, setState] = useState<{
    key: string;
    file: WorkspaceFileContent | null;
    imageUrl: string | null;
    blobUrl: string | null;
    loading: boolean;
    error: boolean;
  }>({
    key: "",
    file: null,
    imageUrl: null,
    blobUrl: null,
    loading: false,
    error: false,
  });

  const key = filePath
    ? `${workspaceId}:${folder ?? ""}:${filePath}:${revision}`
    : "";

  useEffect(() => {
    if (!filePath) return;
    const controller = new AbortController();
    let createdBlobUrl: string | null = null;

    setState({
      key,
      file: null,
      imageUrl: null,
      blobUrl: null,
      loading: true,
      error: false,
    });

    void (async () => {
      try {
        const file = await fetchWorkspaceFileContent(
          workspaceId,
          filePath,
          folder,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        // Serve images (especially SVG) directly from /files/raw so the
        // server's CSP: sandbox header stays intact.
        if (file.kind === "image" && !file.tooLarge) {
          setState({
            key,
            file,
            imageUrl: buildWorkspaceRawFileUrl(
              workspaceId,
              filePath,
              folder,
              revision,
            ),
            blobUrl: null,
            loading: false,
            error: false,
          });
          return;
        }

        // Chromium cannot render PDFs in its built-in viewer under CSP: sandbox,
        // so fetch raw bytes into a Blob URL strictly for PDF previews.
        if (file.kind === "pdf" && !file.tooLarge) {
          const response = await fetch(
            buildWorkspaceRawFileUrl(workspaceId, filePath, folder, revision),
            { cache: "no-store", signal: controller.signal },
          );
          if (!response.ok) throw new Error("Raw preview failed.");
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          createdBlobUrl = URL.createObjectURL(blob);
          setState({
            key,
            file,
            imageUrl: null,
            blobUrl: createdBlobUrl,
            loading: false,
            error: false,
          });
          return;
        }

        setState({
          key,
          file,
          imageUrl: null,
          blobUrl: null,
          loading: false,
          error: false,
        });
      } catch {
        if (controller.signal.aborted) return;
        setState({
          key,
          file: null,
          imageUrl: null,
          blobUrl: null,
          loading: false,
          error: true,
        });
      }
    })();

    return () => {
      controller.abort();
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [workspaceId, filePath, folder, revision, key]);

  if (!filePath) {
    return {
      file: null,
      imageUrl: null,
      blobUrl: null,
      loading: false,
      error: false,
    };
  }
  return {
    file: state.key === key ? state.file : null,
    imageUrl: state.key === key ? state.imageUrl : null,
    blobUrl: state.key === key ? state.blobUrl : null,
    loading: state.key === key ? state.loading : true,
    error: state.key === key ? state.error : false,
  };
}
