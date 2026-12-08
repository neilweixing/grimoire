import { useMemo } from "react";
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { CodeBlockFrame } from "./code-block";
import { parseDiffRows, type DiffRow, type UnifiedDiffLine } from "./diff-rows";
import { useI18n } from "../i18n/i18n";

function DiffSide({
  rows,
  side,
  label,
  name,
}: {
  rows: DiffRow[];
  side: "before" | "after";
  label: string;
  name?: string;
}) {
  return (
    <section
      data-diff-side={side}
      aria-label={label}
      className="min-w-0 first:border-r first:border-border"
    >
      <div className="flex min-h-[32px] items-center gap-[8px] border-b border-border px-[12px] text-[12px] leading-[18px] text-text">
        <span className="shrink-0">{label}</span>
        <span className="min-w-0 truncate" title={name}>
          {name}
        </span>
      </div>
      <div
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="min-w-max font-mono text-[length:var(--font-size-code)] leading-[20px]">
          {rows.map((row, index) => {
            const line = row[side];
            const kind = line?.kind;
            return (
              <div
                key={index}
                data-diff-kind={kind}
                className={`grid min-h-[20px] grid-cols-[40px_18px_minmax(0,1fr)] whitespace-pre pr-[12px] ${kind === "removed" ? "[background:var(--diff-removed-bg)] [color:var(--diff-removed-text)]" : kind === "added" ? "[background:var(--diff-added-bg)] [color:var(--diff-added-text)]" : "text-ink"}`}
              >
                <span
                  aria-hidden="true"
                  className="pr-[8px] text-right text-muted select-none"
                >
                  {line?.number}
                </span>
                <span aria-hidden="true" className="select-none">
                  {kind === "removed" ? "−" : kind === "added" ? "+" : ""}
                </span>
                <span className={row.note ? "text-muted" : undefined}>
                  {row.note ?? line?.text ?? " "}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function DiffSideBySide({
  rows,
  oldName,
  newName,
}: {
  rows: DiffRow[];
  oldName?: string;
  newName?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="overflow-x-auto not-first:border-t not-first:border-border">
      <div className="grid min-w-[560px] grid-cols-2">
        <DiffSide
          rows={rows}
          side="before"
          label={t("diffBefore")}
          name={oldName}
        />
        <DiffSide
          rows={rows}
          side="after"
          label={t("diffAfter")}
          name={newName}
        />
      </div>
    </div>
  );
}

export function DiffUnified({ lines }: { lines: UnifiedDiffLine[] }) {
  return (
    <div
      tabIndex={0}
      className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      <div className="min-w-max font-mono text-[length:var(--font-size-code)] leading-[20px]">
        {lines.map((line, index) => (
          <div
            key={index}
            data-diff-kind={line.kind}
            className={`grid min-h-[20px] grid-cols-[40px_40px_18px_minmax(0,1fr)] whitespace-pre pr-[12px] ${
              line.kind === "removed"
                ? "[background:var(--diff-removed-bg)] [color:var(--diff-removed-text)]"
                : line.kind === "added"
                  ? "[background:var(--diff-added-bg)] [color:var(--diff-added-text)]"
                  : line.kind === "note"
                    ? "text-muted bg-sidebar/40"
                    : "text-ink"
            }`}
          >
            <span
              aria-hidden="true"
              className="pr-[8px] text-right text-muted select-none"
            >
              {line.oldNumber ?? ""}
            </span>
            <span
              aria-hidden="true"
              className="pr-[8px] text-right text-muted select-none"
            >
              {line.newNumber ?? ""}
            </span>
            <span aria-hidden="true" className="select-none">
              {line.kind === "removed" ? "−" : line.kind === "added" ? "+" : ""}
            </span>
            <span>{line.text || " "}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DiffCodeBlock({
  language,
  code,
  components: { Pre, Code },
}: SyntaxHighlighterProps) {
  const files = useMemo(() => parseDiffRows(code), [code]);
  return (
    <CodeBlockFrame language={language} code={code}>
      {files ? (
        files.map((file, index) => (
          <DiffSideBySide
            key={index}
            rows={file.rows}
            oldName={file.oldName}
            newName={file.newName}
          />
        ))
      ) : (
        <Pre>
          <Code>{code}</Code>
        </Pre>
      )}
    </CodeBlockFrame>
  );
}
