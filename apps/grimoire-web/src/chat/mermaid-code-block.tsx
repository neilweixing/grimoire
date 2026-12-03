import { useEffect, useId, useState } from "react";
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { useAuiState } from "@assistant-ui/react";
import { CodeBlockFrame } from "./code-block";
import { renderMermaid } from "./render-mermaid";
import { useI18n } from "../i18n/i18n";
import { useUserPreferences } from "../settings/preferences";

export function MermaidCodeBlock({
  language,
  code,
  components: { Pre, Code },
}: SyntaxHighlighterProps) {
  const { t } = useI18n();
  const {
    preferences: { appearance },
  } = useUserPreferences();
  const running = useAuiState((s) => s.message.status?.type === "running");
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const key = `${appearance}:${code}`;
  const [result, setResult] = useState<{
    key: string;
    svg?: string;
    failed?: boolean;
  }>();
  useEffect(() => {
    if (running) return;
    let current = true;
    const timer = setTimeout(() => {
      void renderMermaid(id, code, appearance).then(
        (svg) => {
          if (current) setResult({ key, svg });
        },
        () => {
          if (current) setResult({ key, failed: true });
        },
      );
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [code, appearance, id, key, running]);
  const rendered = !running && result?.key === key ? result : undefined;
  const source = (
    <Pre>
      <Code>{code}</Code>
    </Pre>
  );
  return (
    <CodeBlockFrame language={language} code={code}>
      {rendered?.svg ? (
        <>
          <div
            className="overflow-x-auto p-[18px] [&_svg]:h-auto [&_svg]:max-w-full"
            role="img"
            aria-label={t("mermaidDiagram")}
            dangerouslySetInnerHTML={{ __html: rendered.svg }}
          />
          <details className="[border-top:1px_solid_var(--theme-border,_#ebe2d9)]">
            <summary className="cursor-pointer px-[18px] py-[8px] text-[12px] leading-[18px] text-text focus-visible:outline-accent">
              {t("viewDiagramSource")}
            </summary>
            {source}
          </details>
        </>
      ) : (
        <>
          {rendered?.failed && (
            <p
              className="px-[18px] pt-[12px] text-[12px] leading-[18px] text-text"
              role="status"
            >
              {t("diagramRenderFailed")}
            </p>
          )}
          {source}
        </>
      )}
    </CodeBlockFrame>
  );
}
