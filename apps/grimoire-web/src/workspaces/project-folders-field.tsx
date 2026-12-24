import { useEffect, useId, useRef, useState } from "react";
import { Folder, FolderPlus, LoaderCircle, Plus, X } from "lucide-react";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";

function folderBasename(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  if (!normalized) return path;
  const parts = normalized.split(/[\\/]/);
  return parts.at(-1) || path;
}

function displayLabels(paths: string[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const base = folderBasename(path);
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const path of paths) {
    const base = folderBasename(path);
    if ((counts.get(base) ?? 0) > 1) {
      const normalized = path.replace(/[\\/]+$/, "");
      const parts = normalized.split(/[\\/]/).filter(Boolean);
      const parent = parts.length >= 2 ? parts.at(-2) : "";
      labels.set(path, parent ? `${parent}/${base}` : path);
    } else {
      labels.set(path, base);
    }
  }
  return labels;
}

export function ProjectFoldersField({
  open,
  primaryPath,
  paths,
  draftPath,
  onDraftPathChange,
  onChange,
  onError,
  onSelectingChange,
  disabled = false,
}: {
  open: boolean;
  /** When provided (edit mode), this folder is fixed at the top and cannot be removed. */
  primaryPath?: string;
  paths: string[];
  draftPath: string;
  onDraftPathChange: (value: string) => void;
  onChange: (paths: string[]) => void;
  onError: (message: string) => void;
  onSelectingChange?: (selecting: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const labelId = useId();
  const [selecting, setSelecting] = useState(false);
  const [manualFallback, setManualFallback] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const onSelectingChangeRef = useRef(onSelectingChange);
  onSelectingChangeRef.current = onSelectingChange;

  useEffect(() => {
    if (!open) {
      request.current?.abort();
      setSelecting(false);
      setManualFallback(false);
      onSelectingChangeRef.current?.(false);
    }
    return () => {
      request.current?.abort();
      onSelectingChangeRef.current?.(false);
    };
  }, [open]);

  const appendPaths = (candidates: string[]) => {
    const existing = new Set<string>([
      ...(primaryPath ? [primaryPath] : []),
      ...paths,
    ]);
    const additions: string[] = [];
    for (const raw of candidates) {
      const value = raw.trim();
      if (!value || existing.has(value)) continue;
      existing.add(value);
      additions.push(value);
    }
    if (additions.length) onChange([...paths, ...additions]);
  };

  const addDraft = () => {
    const value = draftPath.trim();
    if (!value) return;
    appendPaths([value]);
    onDraftPathChange("");
    onError("");
  };

  const browse = async () => {
    const controller = new AbortController();
    request.current = controller;
    setSelecting(true);
    onSelectingChangeRef.current?.(true);
    onError("");
    try {
      const initialPath = draftPath.trim() || paths.at(-1) || primaryPath || "";
      const selected = await api<{ paths?: string[]; path?: string | null }>(
        "/pi/folders/select",
        {
          method: "POST",
          body: JSON.stringify({ initialPath, multiple: true }),
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      const picked = selected.paths ?? (selected.path ? [selected.path] : []);
      if (picked.length) {
        appendPaths(picked);
        onDraftPathChange("");
        setManualFallback(false);
      }
    } catch {
      if (!controller.signal.aborted) {
        setManualFallback(true);
        onError(t("nativeFolderPickerFailed"));
      }
    } finally {
      if (request.current === controller) {
        setSelecting(false);
        onSelectingChangeRef.current?.(false);
      }
    }
  };

  const remove = (index: number) => {
    onChange(paths.filter((_, i) => i !== index));
  };

  const allEntries = primaryPath
    ? [
        { path: primaryPath, removable: false, index: -1 },
        ...paths.map((path, index) => ({
          path,
          removable: true,
          index,
        })),
      ]
    : paths.map((path, index) => ({
        path,
        removable: true,
        index,
      }));
  const labels = displayLabels(allEntries.map((entry) => entry.path));

  return (
    <div className="mt-5" role="group" aria-labelledby={labelId}>
      <span
        id={labelId}
        className="block mb-2.5 text-[13px] leading-5 font-medium text-ink"
      >
        {t("projectFolders")}
      </span>
      <div className="rounded-[12px] border border-[var(--border)] bg-canvas overflow-hidden">
        {allEntries.map((entry) => (
          <div
            key={entry.path}
            className="flex items-center gap-3 min-h-[46px] px-4 border-b border-[var(--border)] min-w-0"
          >
            <Folder size={16} className="shrink-0 text-muted" />
            <span
              className="flex-1 min-w-0 truncate text-[13px] leading-5 text-ink"
              title={entry.path}
            >
              {labels.get(entry.path) ?? entry.path}
            </span>
            {entry.removable && (
              <button
                type="button"
                className="icon-button inline-flex items-center justify-center shrink-0 w-7 h-7 rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink disabled:opacity-50"
                aria-label={`${t("removeFolder")}: ${entry.path}`}
                title={t("removeFolder")}
                disabled={disabled || selecting}
                onClick={() => remove(entry.index)}
              >
                <X size={15} />
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="folder-browse-button flex items-center gap-3 w-full min-h-[46px] px-4 bg-transparent text-left text-[13px] leading-5 text-ink hover:bg-nav-hover disabled:opacity-50 transition-colors"
          disabled={disabled || selecting}
          onClick={() => void browse()}
        >
          {selecting ? (
            <LoaderCircle
              size={16}
              className="shrink-0 text-muted spin animate-grimoire-spin"
            />
          ) : (
            <FolderPlus size={16} className="shrink-0 text-muted" />
          )}
          <span>{t("addFolder")}</span>
        </button>
      </div>
      {manualFallback && (
        <div className="folder-path-control flex items-center gap-2 mt-2.5">
          <input
            type="text"
            aria-label={t("folderPath")}
            className="flex-1 min-w-0 !mt-0 !py-2 rounded-[8px] border border-[var(--border)] bg-canvas px-3 text-[12px] leading-5 text-ink placeholder:text-muted"
            value={draftPath}
            placeholder={t("folderPathPlaceholder")}
            disabled={disabled || selecting}
            onChange={(event) => onDraftPathChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                addDraft();
              }
            }}
          />
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 shrink-0 rounded-[8px] border border-[var(--border)] bg-surface px-3 py-2 text-[12px] leading-5 text-ink hover:bg-nav-hover disabled:opacity-50"
            disabled={disabled || selecting || !draftPath.trim()}
            onClick={addDraft}
          >
            <Plus size={14} />
            {t("addFolder")}
          </button>
        </div>
      )}
    </div>
  );
}
