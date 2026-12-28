import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { ThemedToken } from "shiki";
import type { WorkspaceFileEntry } from "@grimoire/core";
import {
  Check,
  ChevronRight,
  Copy,
  File,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { useUserPreferences } from "../settings/preferences";
import { writeClipboardText } from "../desktop/clipboard";
import { highlightCode } from "../chat/highlight-code";
import { StaticMarkdown } from "../chat/markdown";
import { Select } from "../shared/ui/select";
import {
  fetchWorkspaceFileSearch,
  fetchWorkspaceFileTree,
  formatFileSize,
  useWorkspaceFileContent,
} from "./workspace-files";

const DEFAULT_INNER_TREE_WIDTH = 220;
const MIN_INNER_TREE_WIDTH = 160;
const MAX_INNER_TREE_WIDTH = 360;
const HIGHLIGHT_MAX_LINES = 2000;
const HIGHLIGHT_MAX_BYTES = 200_000;

const IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".ico",
  ".avif",
  ".svg",
]);
const MARKDOWN_EXTS = new Set([".md", ".mdx", ".markdown"]);
const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonc",
  ".css",
  ".scss",
  ".html",
  ".xml",
  ".yaml",
  ".yml",
  ".toml",
  ".sh",
  ".bash",
  ".zsh",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".kt",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".sql",
  ".graphql",
  ".vue",
  ".svelte",
  ".swift",
  ".lua",
]);

function fileExt(name: string): string {
  const index = name.lastIndexOf(".");
  return index === -1 ? "" : name.slice(index).toLowerCase();
}

function parentDir(filePath: string): string {
  const index = filePath.lastIndexOf("/");
  return index === -1 ? "" : filePath.slice(0, index);
}

function folderLabel(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/);
  return parts.at(-1) || folderPath;
}

function FileIcon({ name }: { name: string }) {
  const ext = fileExt(name);
  if (IMAGE_EXTS.has(ext)) {
    return (
      <FileImage
        size={14}
        className="shrink-0 [color:var(--diff-added-text)]"
        aria-hidden="true"
      />
    );
  }
  if (MARKDOWN_EXTS.has(ext)) {
    return (
      <FileText size={14} className="shrink-0 text-accent" aria-hidden="true" />
    );
  }
  if (ext === ".pdf") {
    return (
      <FileText
        size={14}
        className="shrink-0 [color:var(--diff-removed-text)]"
        aria-hidden="true"
      />
    );
  }
  if (CODE_EXTS.has(ext)) {
    return (
      <FileCode2 size={14} className="shrink-0 text-text" aria-hidden="true" />
    );
  }
  return <File size={14} className="shrink-0 text-muted" aria-hidden="true" />;
}

function HighlightedCodeView({
  content,
  language,
}: {
  content: string;
  language: string | null;
}) {
  const {
    preferences: { appearance },
  } = useUserPreferences();
  const lines = useMemo(() => content.split(/\r?\n/), [content]);
  const shouldHighlight =
    Boolean(language) &&
    lines.length <= HIGHLIGHT_MAX_LINES &&
    content.length <= HIGHLIGHT_MAX_BYTES;
  const key = shouldHighlight ? `${language}:${appearance}:${content}` : "";
  const [highlighted, setHighlighted] = useState<{
    key: string;
    tokens: ThemedToken[][];
  }>();

  useEffect(() => {
    if (!shouldHighlight || !language) return;
    let current = true;
    const timer = setTimeout(() => {
      void highlightCode(content, language, appearance)
        .then((tokens) => {
          if (current) setHighlighted({ key, tokens });
        })
        .catch(() => {});
    }, 30);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [content, language, appearance, key, shouldHighlight]);

  const tokenLines =
    shouldHighlight && highlighted?.key === key ? highlighted.tokens : null;

  return (
    <div className="flex-1 min-h-0 overflow-auto py-[8px]">
      <pre className="m-0 font-mono text-[length:var(--font-size-code)] leading-[20px] text-ink">
        <code>
          {(tokenLines ?? lines).map((line, index) => (
            <div
              key={index}
              className="flex min-w-max px-[8px] hover:bg-nav-hover/60"
            >
              <span
                aria-hidden="true"
                className="w-[44px] shrink-0 select-none pr-[12px] text-right font-mono text-[12px] leading-[20px] text-muted tabular-nums"
              >
                {index + 1}
              </span>
              <span className="whitespace-pre pr-[16px]">
                {typeof line === "string"
                  ? line || " "
                  : line.length > 0
                    ? line.map((token, col) => (
                        <Fragment key={col}>
                          <span style={{ color: token.color }}>
                            {token.content}
                          </span>
                        </Fragment>
                      ))
                    : " "}
              </span>
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

function resolveRelativeWorkspacePath(
  currentFilePath: string,
  rawHref: string,
): string | null {
  const withoutHash = rawHref.split("#")[0]?.split("?")[0] ?? "";
  if (!withoutHash) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutHash);
  } catch {
    decoded = withoutHash;
  }
  if (decoded.startsWith("/") || decoded.includes("\0")) return null;
  const resolved = parentDir(currentFilePath).split("/").filter(Boolean);
  for (const part of decoded.replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.length ? resolved.join("/") : null;
}

type VisibleTreeRow =
  | {
      kind: "entry";
      entry: WorkspaceFileEntry;
      depth: number;
      parentPath: string;
    }
  | {
      kind: "error";
      dirPath: string;
      depth: number;
      parentPath: string;
    }
  | {
      kind: "truncated";
      dirPath: string;
      count: number;
      depth: number;
      parentPath: string;
    };

export function FilesPanel({
  active,
  workspaceId,
  primaryFolder,
  additionalPaths,
  onPreviewOpenChange,
  onOpenLink,
}: {
  active: boolean;
  workspaceId: string;
  primaryFolder: string;
  additionalPaths?: readonly string[];
  onPreviewOpenChange?: (open: boolean) => void;
  onOpenLink?: (url: string) => void;
}) {
  const { t } = useI18n();
  const folders = useMemo(() => {
    const all = [primaryFolder, ...(additionalPaths ?? [])];
    return [...new Set(all)];
  }, [primaryFolder, additionalPaths]);
  const hasMultipleFolders = folders.length > 1;

  const [selectedFolder, setSelectedFolder] = useState(primaryFolder);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [treeVisible, setTreeVisible] = useState(true);
  const [treeWidth, setTreeWidth] = useState<number>(() => {
    try {
      const saved = Number(
        localStorage.getItem("grimoire.files.innerTreeWidth"),
      );
      return Number.isFinite(saved) &&
        saved >= MIN_INNER_TREE_WIDTH &&
        saved <= MAX_INNER_TREE_WIDTH
        ? saved
        : DEFAULT_INNER_TREE_WIDTH;
    } catch {
      return DEFAULT_INNER_TREE_WIDTH;
    }
  });
  const [expandedDirs, setExpandedDirs] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [childrenByPath, setChildrenByPath] = useState<
    Record<string, { entries: WorkspaceFileEntry[]; truncated: boolean }>
  >({});
  const [loadingDirs, setLoadingDirs] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [errorDirs, setErrorDirs] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [rootError, setRootError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<{
    entries: WorkspaceFileEntry[];
    truncated: boolean;
    loading: boolean;
    error: boolean;
  }>({ entries: [], truncated: false, loading: false, error: false });
  const [mdView, setMdView] = useState<"rendered" | "source">("rendered");
  const [imageZoom, setImageZoom] = useState(100);
  const [imageDimensions, setImageDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [imageError, setImageError] = useState(false);
  const [copiedKind, setCopiedKind] = useState<"path" | "content" | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const treeControllers = useRef<Map<string, AbortController>>(new Map());
  const onPreviewOpenChangeRef = useRef(onPreviewOpenChange);
  onPreviewOpenChangeRef.current = onPreviewOpenChange;
  const selectedPathRef = useRef(selectedPath);
  selectedPathRef.current = selectedPath;
  const effectiveFolder = folders.includes(selectedFolder)
    ? selectedFolder
    : primaryFolder;

  useEffect(() => {
    setSelectedFolder(primaryFolder);
  }, [primaryFolder]);

  useEffect(() => {
    onPreviewOpenChangeRef.current?.(selectedPath !== null);
  }, [selectedPath]);

  useEffect(
    () => () => {
      onPreviewOpenChangeRef.current?.(false);
    },
    [],
  );

  useEffect(() => {
    try {
      localStorage.setItem("grimoire.files.innerTreeWidth", String(treeWidth));
    } catch {}
  }, [treeWidth]);

  useEffect(() => {
    if (!copiedKind) return;
    const timer = setTimeout(() => setCopiedKind(null), 1600);
    return () => clearTimeout(timer);
  }, [copiedKind]);

  useEffect(() => {
    setImageZoom(100);
    setMdView("rendered");
  }, [selectedPath, effectiveFolder]);

  useEffect(() => {
    setImageDimensions(null);
    setImageError(false);
  }, [selectedPath, effectiveFolder, revision]);

  const loadDirectory = useCallback(
    async (dirPath: string) => {
      treeControllers.current.get(dirPath)?.abort();
      const controller = new AbortController();
      treeControllers.current.set(dirPath, controller);
      setLoadingDirs((prev) => new Set([...prev, dirPath]));
      if (dirPath === "") setRootError(false);
      else {
        setErrorDirs((prev) => {
          if (!prev.has(dirPath)) return prev;
          const next = new Set(prev);
          next.delete(dirPath);
          return next;
        });
      }

      try {
        const result = await fetchWorkspaceFileTree(
          workspaceId,
          dirPath,
          hasMultipleFolders ? effectiveFolder : null,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setChildrenByPath((prev) => ({
          ...prev,
          [dirPath]: {
            entries: result.entries,
            truncated: result.truncated,
          },
        }));
      } catch {
        if (controller.signal.aborted) return;
        if (dirPath === "") setRootError(true);
        else setErrorDirs((prev) => new Set([...prev, dirPath]));
      } finally {
        if (treeControllers.current.get(dirPath) === controller) {
          treeControllers.current.delete(dirPath);
          setLoadingDirs((prev) => {
            const next = new Set(prev);
            next.delete(dirPath);
            return next;
          });
        }
      }
    },
    [workspaceId, effectiveFolder, hasMultipleFolders],
  );

  // Reset cache when folder or workspace changes.
  const folderResetKey = `${workspaceId}\0${effectiveFolder}`;
  const prevFolderKey = useRef(folderResetKey);
  useEffect(() => {
    if (prevFolderKey.current === folderResetKey) return;
    prevFolderKey.current = folderResetKey;
    for (const controller of treeControllers.current.values()) {
      controller.abort();
    }
    treeControllers.current.clear();
    setChildrenByPath({});
    setExpandedDirs(new Set());
    setLoadingDirs(new Set());
    setErrorDirs(new Set());
    setRootError(false);
    setSelectedPath(null);
    setTreeVisible(true);
    setSearchQuery("");
  }, [folderResetKey]);

  useEffect(() => {
    if (!active) return;
    if (!childrenByPath[""]) {
      void loadDirectory("");
    }
  }, [active, effectiveFolder, childrenByPath, loadDirectory]);

  useEffect(
    () => () => {
      for (const controller of treeControllers.current.values()) {
        controller.abort();
      }
      treeControllers.current.clear();
    },
    [],
  );

  const trimmedQuery = searchQuery.trim();
  useEffect(() => {
    if (!active || !trimmedQuery) {
      setSearchResult({
        entries: [],
        truncated: false,
        loading: false,
        error: false,
      });
      return;
    }
    const controller = new AbortController();
    setSearchResult((prev) => ({ ...prev, loading: true, error: false }));
    const timer = setTimeout(() => {
      void fetchWorkspaceFileSearch(
        workspaceId,
        trimmedQuery,
        hasMultipleFolders ? effectiveFolder : null,
        controller.signal,
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setSearchResult({
            entries: res.entries,
            truncated: res.truncated,
            loading: false,
            error: false,
          });
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setSearchResult({
            entries: [],
            truncated: false,
            loading: false,
            error: true,
          });
        });
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    active,
    trimmedQuery,
    workspaceId,
    effectiveFolder,
    hasMultipleFolders,
    revision,
  ]);

  const handleRefresh = useCallback(() => {
    setRevision((value) => value + 1);
    void loadDirectory("");
    for (const dirPath of expandedDirs) {
      void loadDirectory(dirPath);
    }
  }, [loadDirectory, expandedDirs]);

  const toggleDirectory = useCallback(
    (dirPath: string) => {
      setExpandedDirs((prev) => {
        const next = new Set(prev);
        if (next.has(dirPath)) {
          next.delete(dirPath);
        } else {
          next.add(dirPath);
          if (!childrenByPath[dirPath]) {
            void loadDirectory(dirPath);
          }
        }
        return next;
      });
    },
    [childrenByPath, loadDirectory],
  );

  const openFile = useCallback((filePath: string) => {
    const wasCompact = selectedPathRef.current === null;
    setSelectedPath(filePath);
    if (wasCompact) {
      // Do not read the pre-expansion 280px compact drawer width here.
      if (window.innerWidth < 640) {
        setTreeVisible(false);
      }
      return;
    }
    const width =
      containerRef.current?.getBoundingClientRect().width || window.innerWidth;
    if (width < 480) {
      setTreeVisible(false);
    }
  }, []);

  const closePreview = useCallback(() => {
    setSelectedPath(null);
    setTreeVisible(true);
  }, []);

  const visibleRows = useMemo(() => {
    const rows: VisibleTreeRow[] = [];
    const visit = (dirPath: string, depth: number) => {
      const node = childrenByPath[dirPath];
      if (!node) return;
      for (const entry of node.entries) {
        rows.push({ kind: "entry", entry, depth, parentPath: dirPath });
        if (entry.type === "directory" && expandedDirs.has(entry.path)) {
          if (errorDirs.has(entry.path)) {
            rows.push({
              kind: "error",
              dirPath: entry.path,
              depth: depth + 1,
              parentPath: entry.path,
            });
          } else {
            visit(entry.path, depth + 1);
          }
        }
      }
      if (dirPath !== "" && node.truncated) {
        rows.push({
          kind: "truncated",
          dirPath,
          count: node.entries.length,
          depth,
          parentPath: dirPath,
        });
      }
    };
    visit("", 0);
    return rows;
  }, [childrenByPath, expandedDirs, errorDirs]);

  const navigableRows = useMemo(
    () =>
      visibleRows.filter(
        (row): row is Extract<VisibleTreeRow, { kind: "entry" }> =>
          row.kind === "entry",
      ),
    [visibleRows],
  );

  const handleTreeKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    row: Extract<VisibleTreeRow, { kind: "entry" }>,
    navIndex: number,
  ) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = navigableRows[navIndex + 1];
      if (next) rowRefs.current[next.entry.path]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = navigableRows[navIndex - 1];
      if (prev) rowRefs.current[prev.entry.path]?.focus();
    } else if (event.key === "ArrowRight" && row.entry.type === "directory") {
      event.preventDefault();
      if (!expandedDirs.has(row.entry.path)) {
        toggleDirectory(row.entry.path);
      } else {
        const next = navigableRows[navIndex + 1];
        if (next && next.parentPath === row.entry.path) {
          rowRefs.current[next.entry.path]?.focus();
        }
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (row.entry.type === "directory" && expandedDirs.has(row.entry.path)) {
        toggleDirectory(row.entry.path);
      } else if (row.parentPath) {
        rowRefs.current[row.parentPath]?.focus();
      }
    }
  };

  const fileState = useWorkspaceFileContent(
    workspaceId,
    selectedPath,
    hasMultipleFolders ? effectiveFolder : null,
    revision,
  );

  const handleCopy = async (kind: "path" | "content", text: string) => {
    try {
      await writeClipboardText(text);
      setCopiedKind(kind);
    } catch {}
  };

  const resizeInnerTree = (nextWidth: number) => {
    const containerWidth =
      containerRef.current?.getBoundingClientRect().width ?? 700;
    const maxAllowed = Math.min(
      MAX_INNER_TREE_WIDTH,
      Math.max(MIN_INNER_TREE_WIDTH, containerWidth - 220),
    );
    setTreeWidth(
      Math.max(MIN_INNER_TREE_WIDTH, Math.min(maxAllowed, nextWidth)),
    );
  };

  const hasPreview = selectedPath !== null;
  const showTree = !hasPreview || treeVisible;
  const rootNode = childrenByPath[""];
  const rootLoading = loadingDirs.has("") && !rootNode;

  const treePane = (
    <div
      style={hasPreview ? { width: treeWidth } : undefined}
      className={`files-tree-pane flex flex-col min-h-0 ${
        hasPreview ? "shrink-0 border-r border-border" : "flex-1 min-w-0"
      }`}
    >
      {hasMultipleFolders && (
        <div className="flex items-center gap-[8px] px-[10px] py-[6px] border-b border-border bg-sidebar/30 shrink-0">
          <Select
            value={effectiveFolder}
            label={t("projectFolders")}
            className="w-full min-w-0"
            options={folders.map((folderPath) => ({
              value: folderPath,
              label: folderLabel(folderPath),
              description: folderPath,
            }))}
            onChange={(nextFolder) => setSelectedFolder(nextFolder)}
          />
        </div>
      )}

      <div className="h-[40px] shrink-0 flex items-center gap-[6px] px-[10px] border-b border-border">
        <Search size={13} className="shrink-0 text-muted" aria-hidden="true" />
        <input
          type="text"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={t("filesSearchPlaceholder")}
          aria-label={t("filesSearchPlaceholder")}
          className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12px] leading-[18px] text-ink placeholder:text-muted focus-visible:outline-none"
          spellCheck={false}
          autoCapitalize="none"
        />
        {searchQuery && (
          <button
            type="button"
            className="inline-flex items-center justify-center w-[22px] h-[22px] shrink-0 rounded-[5px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
            aria-label={t("filesClearSearch")}
            onClick={() => setSearchQuery("")}
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          className="inline-flex items-center justify-center w-[24px] h-[24px] shrink-0 rounded-[5px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
          aria-label={t("filesRefresh")}
          title={t("filesRefresh")}
          onClick={handleRefresh}
          disabled={loadingDirs.has("")}
        >
          <RotateCw
            size={13}
            className={
              loadingDirs.has("")
                ? "animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
                : undefined
            }
          />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-[6px]">
        {trimmedQuery ? (
          searchResult.loading ? (
            <div className="flex items-center justify-center py-[20px] text-muted">
              <RotateCw
                size={15}
                className="animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
              />
            </div>
          ) : searchResult.error ? (
            <div className="flex flex-col items-center gap-[8px] px-[12px] py-[20px] text-center">
              <p className="m-0 text-[12px] leading-[18px] text-text">
                {t("filesLoadFailed")}
              </p>
            </div>
          ) : searchResult.entries.length === 0 ? (
            <p className="m-0 px-[10px] py-[16px] text-[12px] leading-[18px] text-muted text-center">
              {t("filesSearchEmpty")}
            </p>
          ) : (
            <div className="flex flex-col gap-[1px]" role="listbox">
              {searchResult.entries.map((entry) => {
                const selected = selectedPath === entry.path;
                const dir = parentDir(entry.path);
                return (
                  <button
                    key={entry.path}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    title={entry.path}
                    className={`w-full flex items-center gap-[6px] px-[8px] py-[5px] rounded-[6px] text-left ${
                      selected
                        ? "bg-chat-selected text-ink font-medium"
                        : "bg-transparent text-ink hover:bg-nav-hover"
                    }`}
                    onClick={() => openFile(entry.path)}
                  >
                    <FileIcon name={entry.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] leading-[18px]">
                        {entry.name}
                      </span>
                      {dir && (
                        <span className="block truncate font-mono text-[12px] leading-[16px] text-muted font-normal">
                          {dir}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
              {searchResult.truncated && (
                <p className="m-0 px-[8px] pt-[6px] text-[12px] leading-[18px] text-muted">
                  {t("filesTruncatedNotice", {
                    count: searchResult.entries.length,
                  })}
                </p>
              )}
            </div>
          )
        ) : rootLoading ? (
          <div className="flex items-center justify-center py-[24px] text-muted">
            <RotateCw
              size={15}
              className="animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
            />
          </div>
        ) : rootError ? (
          <div className="flex flex-col items-center justify-center gap-[10px] p-[20px] text-center">
            <p className="m-0 text-[12px] leading-[18px] text-text">
              {t("filesLoadFailed")}
            </p>
            <button
              type="button"
              className="inline-flex items-center justify-center gap-[6px] min-h-[28px] px-[10px] rounded-[6px] border border-border bg-surface text-[12px] leading-[18px] text-ink hover:bg-nav-hover"
              onClick={() => void loadDirectory("")}
            >
              {t("filesRetry")}
            </button>
          </div>
        ) : visibleRows.length === 0 ? (
          <p className="m-0 px-[10px] py-[16px] text-[12px] leading-[18px] text-muted text-center">
            {t("filesEmptyFolder")}
          </p>
        ) : (
          <div
            role="tree"
            aria-label={t("workspaceFiles")}
            className="flex flex-col gap-[1px]"
          >
            {(() => {
              let nextNavIndex = 0;
              return visibleRows.map((row) => {
                if (row.kind === "error") {
                  return (
                    <div
                      key={`error:${row.dirPath}`}
                      style={{ paddingLeft: 8 + row.depth * 14 + 19 }}
                      className="flex items-center gap-[6px] pr-[8px] py-[4px] text-[12px] leading-[18px] text-muted"
                    >
                      <span className="truncate">{t("filesLoadFailed")}</span>
                      <button
                        type="button"
                        className="shrink-0 text-accent hover:underline"
                        onClick={() => void loadDirectory(row.dirPath)}
                      >
                        {t("filesRetry")}
                      </button>
                    </div>
                  );
                }
                if (row.kind === "truncated") {
                  return (
                    <p
                      key={`truncated:${row.dirPath}`}
                      style={{ paddingLeft: 8 + row.depth * 14 + 19 }}
                      className="m-0 pr-[8px] py-[4px] text-[12px] leading-[18px] text-muted"
                    >
                      {t("filesTruncatedNotice", { count: row.count })}
                    </p>
                  );
                }
                const { entry, depth } = row;
                const navIndex = nextNavIndex++;
                const isDir = entry.type === "directory";
                const expanded = isDir && expandedDirs.has(entry.path);
                const isLoading = isDir && loadingDirs.has(entry.path);
                const selected = !isDir && selectedPath === entry.path;
                const paddingLeft = 8 + depth * 14;
                return (
                  <button
                    key={entry.path}
                    ref={(node) => {
                      rowRefs.current[entry.path] = node;
                    }}
                    type="button"
                    role="treeitem"
                    aria-expanded={isDir ? expanded : undefined}
                    aria-selected={isDir ? undefined : selected}
                    aria-level={depth + 1}
                    title={entry.path}
                    style={{ paddingLeft }}
                    className={`w-full flex items-center gap-[6px] pr-[8px] py-[4px] rounded-[6px] text-left text-[12px] leading-[18px] focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent focus-visible:-outline-offset-1 ${
                      selected
                        ? "bg-chat-selected text-ink font-medium"
                        : "bg-transparent text-ink hover:bg-nav-hover"
                    }`}
                    onClick={() => {
                      if (isDir) toggleDirectory(entry.path);
                      else openFile(entry.path);
                    }}
                    onKeyDown={(event) =>
                      handleTreeKeyDown(event, row, navIndex)
                    }
                  >
                    {isDir ? (
                      <>
                        {isLoading ? (
                          <RotateCw
                            size={13}
                            className="shrink-0 text-muted animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronRight
                            size={13}
                            className={`shrink-0 text-muted transition-transform duration-150 motion-reduce:transition-none ${
                              expanded ? "rotate-90" : ""
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        {expanded ? (
                          <FolderOpen
                            size={14}
                            className="shrink-0 text-muted"
                            aria-hidden="true"
                          />
                        ) : (
                          <Folder
                            size={14}
                            className="shrink-0 text-muted"
                            aria-hidden="true"
                          />
                        )}
                      </>
                    ) : (
                      <>
                        <span
                          className="w-[13px] shrink-0"
                          aria-hidden="true"
                        />
                        <FileIcon name={entry.name} />
                      </>
                    )}
                    <span className="truncate">{entry.name}</span>
                  </button>
                );
              });
            })()}
            {rootNode?.truncated && (
              <p className="m-0 px-[8px] pt-[6px] text-[12px] leading-[18px] text-muted">
                {t("filesTruncatedNotice", { count: rootNode.entries.length })}
              </p>
            )}
          </div>
        )}
      </div>

      {!hasPreview && visibleRows.length > 0 && !trimmedQuery && (
        <div className="shrink-0 px-[12px] py-[8px] border-t border-border text-[12px] leading-[18px] text-muted">
          {t("filesSelectHint")}
        </div>
      )}
    </div>
  );

  const previewPane = hasPreview && (
    <div className="files-preview-pane flex-1 min-w-0 min-h-0 flex flex-col">
      <div className="min-h-[40px] shrink-0 flex flex-wrap items-center justify-between gap-[6px] px-[10px] py-[5px] border-b border-border bg-sidebar/40">
        <div className="flex items-center gap-[6px] min-w-0 flex-1">
          <button
            type="button"
            className="inline-flex items-center justify-center w-[26px] h-[26px] shrink-0 rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
            aria-label={
              treeVisible ? t("filesCollapseTree") : t("filesExpandTree")
            }
            title={treeVisible ? t("filesCollapseTree") : t("filesExpandTree")}
            onClick={() => setTreeVisible((current) => !current)}
          >
            {treeVisible ? (
              <PanelLeftClose size={14} />
            ) : (
              <PanelLeftOpen size={14} />
            )}
          </button>
          <FileIcon name={selectedPath} />
          <span
            className="min-w-0 truncate font-mono text-[12px] leading-[18px] text-ink"
            title={selectedPath}
          >
            {selectedPath}
          </span>
          {fileState.file && (
            <span className="hidden sm:inline shrink-0 text-[12px] leading-[18px] text-muted tabular-nums">
              {formatFileSize(fileState.file.size)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-[4px] shrink-0">
          {fileState.file?.kind === "markdown" && !fileState.file.tooLarge && (
            <div
              className="inline-flex items-center p-[2px] mr-[4px] rounded-[6px] border border-border bg-sidebar/60 text-[12px] leading-[18px]"
              role="tablist"
              aria-label={t("workspaceFiles")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mdView === "rendered"}
                className={`px-[8px] py-[1px] rounded-[4px] ${
                  mdView === "rendered"
                    ? "bg-surface text-ink font-medium"
                    : "bg-transparent text-text hover:text-ink"
                }`}
                onClick={() => setMdView("rendered")}
              >
                {t("filesMarkdownPreview")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mdView === "source"}
                className={`px-[8px] py-[1px] rounded-[4px] ${
                  mdView === "source"
                    ? "bg-surface text-ink font-medium"
                    : "bg-transparent text-text hover:text-ink"
                }`}
                onClick={() => setMdView("source")}
              >
                {t("filesMarkdownSource")}
              </button>
            </div>
          )}

          {fileState.file?.kind === "image" &&
            fileState.imageUrl &&
            !imageError && (
              <div className="inline-flex items-center gap-[2px] mr-[4px] text-[12px] leading-[18px] text-text">
                <button
                  type="button"
                  className="inline-flex items-center justify-center w-[24px] h-[24px] rounded-[5px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
                  aria-label={t("filesZoomOut")}
                  title={t("filesZoomOut")}
                  onClick={() => setImageZoom((z) => Math.max(25, z - 25))}
                >
                  <Minus size={13} />
                </button>
                <button
                  type="button"
                  className="px-[4px] h-[24px] rounded-[5px] bg-transparent font-mono text-[12px] text-ink hover:bg-nav-hover tabular-nums"
                  aria-label={t("filesZoomReset")}
                  title={t("filesZoomReset")}
                  onClick={() => setImageZoom(100)}
                >
                  {imageZoom}%
                </button>
                <button
                  type="button"
                  className="inline-flex items-center justify-center w-[24px] h-[24px] rounded-[5px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
                  aria-label={t("filesZoomIn")}
                  title={t("filesZoomIn")}
                  onClick={() => setImageZoom((z) => Math.min(300, z + 25))}
                >
                  <Plus size={13} />
                </button>
              </div>
            )}

          <button
            type="button"
            className="inline-flex items-center justify-center w-[26px] h-[26px] rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink"
            aria-label={
              copiedKind === "path" ? t("filesCopied") : t("filesCopyPath")
            }
            title={
              copiedKind === "path" ? t("filesCopied") : t("filesCopyPath")
            }
            onClick={() => void handleCopy("path", selectedPath)}
          >
            {copiedKind === "path" ? <Check size={13} /> : <Copy size={13} />}
          </button>

          {fileState.file?.content !== null &&
            fileState.file?.content !== undefined && (
              <button
                type="button"
                className="inline-flex items-center justify-center gap-[4px] h-[26px] px-[8px] rounded-[6px] bg-transparent text-[12px] leading-[18px] text-text hover:bg-nav-hover hover:text-ink"
                aria-label={
                  copiedKind === "content"
                    ? t("filesCopied")
                    : t("filesCopyContent")
                }
                onClick={() =>
                  void handleCopy("content", fileState.file!.content!)
                }
              >
                {copiedKind === "content" ? (
                  <Check size={13} />
                ) : (
                  <Copy size={13} />
                )}
                <span className="hidden md:inline">
                  {copiedKind === "content"
                    ? t("filesCopied")
                    : t("filesCopyContent")}
                </span>
              </button>
            )}

          <button
            type="button"
            className="inline-flex items-center justify-center w-[26px] h-[26px] rounded-[6px] bg-transparent text-muted hover:bg-nav-hover hover:text-ink files-preview-close"
            aria-label={t("filesClosePreview")}
            title={t("filesClosePreview")}
            onClick={closePreview}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {fileState.loading ? (
          <div className="flex-1 flex items-center justify-center text-muted">
            <RotateCw
              size={16}
              className="animate-[grimoire-spin_1.2s_linear_infinite] motion-reduce:animate-none"
            />
          </div>
        ) : fileState.error || imageError ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-[10px] p-[24px] text-center">
            <p className="m-0 text-[12px] leading-[18px] text-text">
              {t("filesContentLoadFailed")}
            </p>
            <button
              type="button"
              className="inline-flex items-center justify-center min-h-[28px] px-[10px] rounded-[6px] border border-border bg-surface text-[12px] leading-[18px] text-ink hover:bg-nav-hover"
              onClick={() => {
                setImageError(false);
                setRevision((v) => v + 1);
              }}
            >
              {t("filesRetry")}
            </button>
          </div>
        ) : !fileState.file ? null : fileState.file.tooLarge ? (
          <div className="flex-1 flex items-center justify-center p-[24px] text-center text-[12px] leading-[18px] text-text">
            {t("filesTooLarge")}
          </div>
        ) : fileState.file.kind === "binary" ? (
          <div className="flex-1 flex items-center justify-center p-[24px] text-center text-[12px] leading-[18px] text-text">
            {t("filesBinaryUnsupported")}
          </div>
        ) : fileState.file.kind === "image" && fileState.imageUrl ? (
          <div className="flex-1 min-h-0 overflow-auto p-[20px] flex">
            <div className="m-auto flex flex-col items-center gap-[12px]">
              <div className="rounded-[10px] border border-border bg-surface p-[12px]">
                <img
                  src={fileState.imageUrl}
                  alt={fileState.file.name}
                  onLoad={(event) => {
                    const img = event.currentTarget;
                    if (img.naturalWidth && img.naturalHeight) {
                      setImageDimensions({
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      });
                    }
                  }}
                  onError={() => setImageError(true)}
                  style={
                    imageZoom !== 100 && imageDimensions
                      ? {
                          width: Math.round(
                            (imageDimensions.width * imageZoom) / 100,
                          ),
                          height: "auto",
                          maxWidth: "none",
                        }
                      : { maxWidth: "100%", height: "auto" }
                  }
                  className="block rounded-[4px]"
                />
              </div>
              {imageDimensions && (
                <span className="px-[10px] py-[2px] rounded-full border border-border bg-sidebar text-[12px] leading-[18px] text-text tabular-nums">
                  {imageDimensions.width} × {imageDimensions.height}
                </span>
              )}
            </div>
          </div>
        ) : fileState.file.kind === "pdf" && fileState.blobUrl ? (
          <iframe
            src={fileState.blobUrl}
            title={fileState.file.name}
            className="w-full h-full flex-1 border-0 bg-surface"
          />
        ) : fileState.file.kind === "markdown" &&
          mdView === "rendered" &&
          fileState.file.content !== null ? (
          <div className="flex-1 min-h-0 overflow-auto p-[20px]">
            <StaticMarkdown
              text={fileState.file.content}
              onOpenLink={onOpenLink}
              onOpenRelativeLink={(href) => {
                const target = resolveRelativeWorkspacePath(selectedPath, href);
                if (target) openFile(target);
              }}
            />
          </div>
        ) : fileState.file.content !== null ? (
          <HighlightedCodeView
            content={fileState.file.content}
            language={fileState.file.language}
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      ref={containerRef}
      className="files-panel flex flex-1 min-h-0 min-w-0 overflow-hidden"
    >
      {showTree && treePane}
      {hasPreview && showTree && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("filesResizeTree")}
          tabIndex={0}
          className="files-resize-handle hidden sm:block w-[6px] -ml-[3px] z-[2] shrink-0 cursor-col-resize [touch-action:none] hover:[background:var(--theme-focus,_#a65f4320)] focus-visible:[background:var(--theme-focus,_#a65f4320)]"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { x: event.clientX, width: treeWidth };
          }}
          onPointerMove={(event) => {
            if (!dragRef.current) return;
            resizeInnerTree(
              dragRef.current.width + event.clientX - dragRef.current.x,
            );
          }}
          onPointerUp={(event) => {
            dragRef.current = null;
            event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onLostPointerCapture={() => {
            dragRef.current = null;
          }}
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            resizeInnerTree(
              treeWidth + (event.key === "ArrowRight" ? 20 : -20),
            );
          }}
        />
      )}
      {previewPane}
    </div>
  );
}
