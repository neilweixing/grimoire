import { useEffect, useMemo, useState } from "react";
import { useAui } from "@assistant-ui/react";
import type {
  WorkspaceGitDiffScope,
  WorkspaceGitFile,
  WorkspaceGitFileStatus,
  WorkspaceGitStatus,
} from "@grimoire/core";
import {
  Check,
  Columns2,
  Copy,
  FileCode2,
  GitBranch,
  MessageSquarePlus,
  RotateCw,
  Rows2,
} from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { writeClipboardText } from "../desktop/clipboard";
import { parseDiffRows } from "../chat/diff-rows";
import { DiffSideBySide, DiffUnified } from "../chat/diff-code-block";
import { Select } from "../shared/ui/select";
import { useWorkspaceGitDiff } from "./git-changes";

type DiffLayout = "unified" | "split";

function splitPath(filePath: string): { name: string; dir: string } {
  const index = filePath.lastIndexOf("/");
  if (index === -1) return { name: filePath, dir: "" };
  return { name: filePath.slice(index + 1), dir: filePath.slice(0, index) };
}

function statusBadge(status: WorkspaceGitFileStatus): {
  letter: string;
  className: string;
} {
  switch (status) {
    case "added":
      return {
        letter: "A",
        className: "[color:var(--diff-added-text)]",
      };
    case "deleted":
      return {
        letter: "D",
        className: "[color:var(--diff-removed-text)]",
      };
    case "renamed":
      return {
        letter: "R",
        className: "text-text",
      };
    case "untracked":
      return {
        letter: "?",
        className: "text-muted",
      };
    case "unmerged":
      return {
        letter: "U",
        className: "[color:var(--theme-danger,_#9c2a25)]",
      };
    default:
      return {
        letter: "M",
        className: "[color:var(--theme-warning,_#a18c68)]",
      };
  }
}

export function ChangesPanel({
  active,
  workspaceId,
  status,
  selectedFolder,
  onSelectFolder,
  loading,
  error,
  revision,
  onRefresh,
  onFocusChat,
}: {
  active: boolean;
  workspaceId: string;
  status: WorkspaceGitStatus | null;
  selectedFolder?: string | null;
  onSelectFolder?: (folder: string) => void;
  loading: boolean;
  error: boolean;
  revision: number;
  onRefresh(): void;
  onFocusChat?: () => void;
}) {
  const { t } = useI18n();
  const aui = useAui();
  const [scope, setScope] = useState<WorkspaceGitDiffScope>("all");
  const [layout, setLayout] = useState<DiffLayout>(() => {
    try {
      const saved = localStorage.getItem("grimoire.changes.layout");
      return saved === "split" ? "split" : "unified";
    } catch {
      return "unified";
    }
  });
  const [selectedFile, setSelectedFile] = useState<{
    folder: string | null;
    path: string;
  } | null>(null);
  const [internalFolder, setInternalFolder] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const effectiveSelectedFolder =
    onSelectFolder !== undefined
      ? selectedFolder
      : (internalFolder ?? selectedFolder);
  const folders = status?.folders ?? [];
  const hasMultipleFolders = folders.length > 1;
  const activeFolderStatus = useMemo(() => {
    if (!folders.length) return status;
    return (
      folders.find((entry) => entry.folder === effectiveSelectedFolder) ??
      folders.find((entry) => entry.isRepo) ??
      folders[0]!
    );
  }, [folders, effectiveSelectedFolder, status]);
  const activeFolderPath =
    hasMultipleFolders && activeFolderStatus && "folder" in activeFolderStatus
      ? activeFolderStatus.folder
      : null;

  const selectedPath =
    selectedFile?.folder === activeFolderPath ? selectedFile.path : null;

  const filteredFiles = useMemo(() => {
    const files = activeFolderStatus?.files ?? [];
    if (scope === "staged") return files.filter((file) => file.staged);
    if (scope === "unstaged") return files.filter((file) => file.unstaged);
    return files;
  }, [activeFolderStatus?.files, scope]);

  const activeFile: WorkspaceGitFile | null = useMemo(() => {
    if (!filteredFiles.length) return null;
    return (
      filteredFiles.find((file) => file.path === selectedPath) ??
      filteredFiles[0]!
    );
  }, [filteredFiles, selectedPath]);

  const diffState = useWorkspaceGitDiff(
    workspaceId,
    active && activeFile ? activeFile.path : null,
    scope,
    revision,
    activeFolderPath,
  );
  const parsedDiff = useMemo(
    () => (diffState.diff?.patch ? parseDiffRows(diffState.diff.patch) : null),
    [diffState.diff?.patch],
  );

  const folderSelector = hasMultipleFolders && (
    <div className="flex items-center gap-[8px] px-[12px] py-[6px] border-b border-border bg-sidebar/30">
      <Select
        value={activeFolderPath ?? ""}
        label={t("projectFolders")}
        className="w-full min-w-0"
        options={folders.map((entry) => ({
          value: entry.folder,
          label: entry.name,
          description: entry.isRepo
            ? (entry.branch ?? undefined)
            : t("changesNotGitTitle"),
        }))}
        onChange={(nextFolder) => {
          setSelectedFile(null);
          if (onSelectFolder) onSelectFolder(nextFolder);
          else setInternalFolder(nextFolder);
        }}
      />
    </div>
  );

  useEffect(() => {
    try {
      localStorage.setItem("grimoire.changes.layout", layout);
    } catch {}
  }, [layout]);

  useEffect(() => {
    if (!copiedPath) return;
    const timer = setTimeout(() => setCopiedPath(null), 1600);
    return () => clearTimeout(timer);
  }, [copiedPath]);

  const statusLabel = (fileStatus: WorkspaceGitFileStatus) => {
    switch (fileStatus) {
      case "added":
        return t("changesStatusAdded");
      case "deleted":
        return t("changesStatusDeleted");
      case "renamed":
        return t("changesStatusRenamed");
      case "untracked":
        return t("changesStatusUntracked");
      case "unmerged":
        return t("changesStatusUnmerged");
      default:
        return t("changesStatusModified");
    }
  };

  const handleCopyPath = async (filePath: string) => {
    try {
      await writeClipboardText(filePath);
      setCopiedPath(filePath);
    } catch {}
  };

  const handleAskAgent = (filePath: string) => {
    const prompt = t("changesAskAgentPrompt", { path: filePath });
    const currentText = aui.composer.getState().text;
    const nextText = currentText.trim()
      ? `${currentText.trimEnd()}\n${prompt}`
      : prompt;
    aui.composer.setText(nextText);
    onFocusChat?.();
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
    });
  };

  if (error && !status) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-[12px] p-[24px] text-center">
        <p className="m-0 text-[13px] leading-[20px] text-text">
          {t("changesLoadFailed")}
        </p>
        <button
          type="button"
          className="inline-flex items-center justify-center gap-[6px] min-h-[32px] px-[12px] rounded-[8px] border border-border bg-surface text-[12px] leading-[20px] text-ink hover:bg-nav-hover"
          onClick={onRefresh}
        >
          <RotateCw size={14} />
          {t("changesRefresh")}
        </button>
      </div>
    );
  }

  if (activeFolderStatus && !activeFolderStatus.isRepo) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {folderSelector}
        <div className="flex-1 flex flex-col items-center justify-center gap-[8px] p-[24px] text-center">
          <GitBranch size={24} className="text-muted" />
          <p className="m-0 text-[14px] leading-[20px] font-medium text-ink">
            {t("changesNotGitTitle")}
          </p>
          <p className="m-0 max-w-[280px] text-[12px] leading-[18px] text-text">
            {t("changesNotGitDescription")}
          </p>
        </div>
      </div>
    );
  }

  if (activeFolderStatus && activeFolderStatus.files.length === 0) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {folderSelector}
        <div className="flex-1 flex flex-col items-center justify-center gap-[8px] p-[24px] text-center">
          <Check size={24} className="text-muted" />
          <p className="m-0 text-[14px] leading-[20px] font-medium text-ink">
            {t("changesCleanTitle")}
          </p>
          <p className="m-0 max-w-[280px] text-[12px] leading-[18px] text-text">
            {activeFolderStatus.branch
              ? t("changesCleanBranch", { branch: activeFolderStatus.branch })
              : t("changesCleanDescription")}
          </p>
          <button
            type="button"
            className="mt-[4px] inline-flex items-center justify-center gap-[6px] min-h-[30px] px-[10px] rounded-[8px] border border-border bg-transparent text-[12px] leading-[18px] text-text hover:bg-nav-hover hover:text-ink"
            onClick={onRefresh}
            disabled={loading}
          >
            <RotateCw
              size={13}
              className={
                loading
                  ? "animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
                  : undefined
              }
            />
            {t("changesRefresh")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {folderSelector}
      <div className="flex items-center justify-between gap-[8px] min-h-[44px] px-[12px] py-[6px] border-b border-border">
        <div
          className="inline-flex items-center gap-[4px]"
          role="tablist"
          aria-label={t("workspaceChanges")}
        >
          {(["all", "staged", "unstaged"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={scope === option}
              className={`px-[8px] py-[4px] rounded-[6px] text-[12px] leading-[18px] bg-transparent ${
                scope === option
                  ? "bg-chat-selected text-ink font-medium"
                  : "text-text hover:bg-nav-hover hover:text-ink"
              }`}
              onClick={() => setScope(option)}
            >
              {t(
                option === "all"
                  ? "changesScopeAll"
                  : option === "staged"
                    ? "changesScopeStaged"
                    : "changesScopeUnstaged",
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-[6px] min-w-0">
          {activeFolderStatus && activeFolderStatus.summary.additions > 0 && (
            <span className="font-mono text-[12px] leading-[18px] [color:var(--diff-added-text)]">
              +{activeFolderStatus.summary.additions}
            </span>
          )}
          {activeFolderStatus && activeFolderStatus.summary.deletions > 0 && (
            <span className="font-mono text-[12px] leading-[18px] [color:var(--diff-removed-text)]">
              −{activeFolderStatus.summary.deletions}
            </span>
          )}
          {activeFolderStatus?.branch && (
            <span
              className="inline-flex items-center gap-[4px] min-w-0 max-w-[110px] text-[12px] leading-[18px] text-muted"
              title={activeFolderStatus.branch}
            >
              <GitBranch size={12} className="shrink-0" />
              <span className="truncate">{activeFolderStatus.branch}</span>
            </span>
          )}
          <button
            type="button"
            className="inline-flex items-center justify-center w-[28px] h-[28px] rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
            aria-label={t("changesRefresh")}
            title={t("changesRefresh")}
            onClick={onRefresh}
            disabled={loading}
          >
            <RotateCw
              size={14}
              className={
                loading
                  ? "animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
                  : undefined
              }
            />
          </button>
          <button
            type="button"
            className={`inline-flex items-center justify-center w-[28px] h-[28px] rounded-[6px] bg-transparent hover:bg-nav-hover hover:text-ink ${layout === "split" ? "bg-accent-soft text-accent" : "text-muted"}`}
            aria-label={
              layout === "split"
                ? t("changesUnifiedView")
                : t("changesSideBySideView")
            }
            title={
              layout === "split"
                ? t("changesUnifiedView")
                : t("changesSideBySideView")
            }
            aria-pressed={layout === "split"}
            onClick={() =>
              setLayout((current) =>
                current === "split" ? "unified" : "split",
              )
            }
          >
            {layout === "split" ? <Rows2 size={14} /> : <Columns2 size={14} />}
          </button>
        </div>
      </div>

      <div
        className="max-h-[34%] min-h-[88px] overflow-y-auto border-b border-border p-[6px]"
        role="listbox"
        aria-label={t("workspaceChanges")}
        onKeyDown={(event) => {
          if (
            !filteredFiles.length ||
            !["ArrowDown", "ArrowUp"].includes(event.key)
          )
            return;
          event.preventDefault();
          const currentIndex = filteredFiles.findIndex(
            (file) => file.path === activeFile?.path,
          );
          const nextIndex =
            event.key === "ArrowDown"
              ? Math.min(filteredFiles.length - 1, currentIndex + 1)
              : Math.max(0, currentIndex - 1);
          setSelectedFile({
            folder: activeFolderPath,
            path: filteredFiles[nextIndex]!.path,
          });
        }}
      >
        {filteredFiles.length === 0 ? (
          <p className="m-0 px-[8px] py-[12px] text-[12px] leading-[18px] text-muted">
            {t("changesEmptyScope")}
          </p>
        ) : (
          filteredFiles.map((file) => {
            const { name, dir } = splitPath(file.path);
            const badge = statusBadge(file.status);
            const selected = activeFile?.path === file.path;
            return (
              <button
                key={file.path}
                type="button"
                role="option"
                aria-selected={selected}
                className={`w-full flex items-center gap-[8px] px-[8px] py-[6px] rounded-[6px] text-left bg-transparent ${
                  selected
                    ? "bg-chat-selected text-ink font-medium"
                    : "text-ink hover:bg-nav-hover"
                }`}
                onClick={() =>
                  setSelectedFile({
                    folder: activeFolderPath,
                    path: file.path,
                  })
                }
              >
                <span
                  className={`w-[14px] shrink-0 font-mono text-[12px] leading-[18px] font-semibold text-center ${badge.className}`}
                  title={statusLabel(file.status)}
                  aria-label={statusLabel(file.status)}
                >
                  {badge.letter}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-[13px] leading-[20px]">
                    {name}
                  </span>
                  {(dir || file.oldPath) && (
                    <span className="block truncate text-[12px] leading-[18px] text-muted font-normal">
                      {file.oldPath ? `${file.oldPath} → ${file.path}` : dir}
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-[4px] shrink-0 font-mono text-[12px] leading-[16px]">
                  {file.additions !== null && file.additions > 0 && (
                    <span className="[color:var(--diff-added-text)]">
                      +{file.additions}
                    </span>
                  )}
                  {file.deletions !== null && file.deletions > 0 && (
                    <span className="[color:var(--diff-removed-text)]">
                      −{file.deletions}
                    </span>
                  )}
                </span>
              </button>
            );
          })
        )}
        {activeFolderStatus?.truncated && (
          <p className="m-0 px-[8px] pt-[6px] pb-[4px] text-[12px] leading-[18px] text-muted">
            {t("changesTruncatedNotice", {
              shown: activeFolderStatus.files.length,
              total: activeFolderStatus.summary.files,
            })}
          </p>
        )}
      </div>

      {activeFile && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between gap-[8px] px-[12px] py-[8px] border-b border-border bg-sidebar/40">
            <div className="flex items-center gap-[6px] min-w-0">
              <FileCode2 size={14} className="shrink-0 text-muted" />
              <span
                className="min-w-0 truncate font-mono text-[12px] leading-[18px] text-ink"
                title={activeFile.path}
              >
                {activeFile.path}
              </span>
            </div>
            <div className="flex items-center gap-[4px] shrink-0">
              <button
                type="button"
                className="inline-flex items-center justify-center gap-[5px] min-h-[28px] px-[8px] rounded-[6px] bg-transparent text-[12px] leading-[18px] text-text hover:bg-nav-hover hover:text-ink"
                onClick={() => void handleCopyPath(activeFile.path)}
              >
                {copiedPath === activeFile.path ? (
                  <Check size={13} />
                ) : (
                  <Copy size={13} />
                )}
                <span>
                  {copiedPath === activeFile.path
                    ? t("changesPathCopied")
                    : t("changesCopyPath")}
                </span>
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center gap-[5px] min-h-[28px] px-[8px] rounded-[6px] bg-transparent text-[12px] leading-[18px] text-ink hover:bg-accent-soft hover:text-accent"
                onClick={() => handleAskAgent(activeFile.path)}
              >
                <MessageSquarePlus size={13} />
                <span>{t("changesAskAgent")}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-auto">
            {diffState.loading && !diffState.diff ? (
              <div className="flex items-center justify-center p-[24px] text-[12px] leading-[18px] text-muted">
                <RotateCw
                  size={15}
                  className="animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
                />
              </div>
            ) : diffState.error ? (
              <div className="flex flex-col items-center justify-center gap-[8px] p-[24px] text-center">
                <p className="m-0 text-[12px] leading-[18px] text-text">
                  {t("changesDiffLoadFailed")}
                </p>
              </div>
            ) : diffState.diff?.binary ? (
              <div className="flex items-center justify-center p-[24px] text-[12px] leading-[18px] text-text text-center">
                {t("changesBinaryFile")}
              </div>
            ) : diffState.diff?.tooLarge ? (
              <div className="flex items-center justify-center p-[24px] text-[12px] leading-[18px] text-text text-center">
                {t("changesTooLargeFile")}
              </div>
            ) : parsedDiff && parsedDiff.length > 0 ? (
              parsedDiff.map((file, index) =>
                layout === "split" ? (
                  <DiffSideBySide
                    key={index}
                    rows={file.rows}
                    oldName={file.oldName}
                    newName={file.newName}
                  />
                ) : (
                  <DiffUnified key={index} lines={file.unified} />
                ),
              )
            ) : diffState.diff?.patch ? (
              <pre className="m-0 p-[12px] font-mono text-[length:var(--font-size-code)] leading-[20px] text-ink whitespace-pre">
                {diffState.diff.patch}
              </pre>
            ) : (
              <div className="flex items-center justify-center p-[24px] text-[12px] leading-[18px] text-text text-center">
                {t("changesEmptyScope")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
