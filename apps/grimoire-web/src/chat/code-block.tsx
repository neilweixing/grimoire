import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import type { ThemedToken } from "shiki";
import { Check, Copy } from "lucide-react";
import { writeClipboardText } from "../desktop/clipboard";
import { useI18n } from "../i18n/i18n";
import { useUserPreferences } from "../settings/preferences";
import { highlightCode } from "./highlight-code";

export function CodeBlockFrame({
  language,
  code,
  children,
}: {
  language: string;
  code: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  const copied = copiedCode === code;
  const label = copied ? t("copied") : t("copyCode");
  return (
    <div
      data-code-block=""
      className="my-[16px] min-w-0 overflow-hidden rounded-[8px] [border:1px_solid_var(--theme-border,_#ebe2d9)] [background:var(--theme-code,_#f4efeb)]"
    >
      <div className="flex h-[36px] items-center justify-between gap-[8px] pr-[8px] pl-[18px] text-[12px] leading-[18px] [border-bottom:1px_solid_var(--theme-border,_#ebe2d9)]">
        <span className="min-w-0 truncate text-muted">{language}</span>
        <button
          type="button"
          className="icon-button inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[6px] bg-transparent text-muted hover:[background:var(--theme-hover,_#efe7e0)] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          aria-label={label}
          title={label}
          data-copied={copied ? "true" : undefined}
          onClick={() => {
            void writeClipboardText(code)
              .then(() => {
                if (!mounted.current) return;
                setCopiedCode(code);
                clearTimeout(timer.current);
                timer.current = setTimeout(() => setCopiedCode(null), 2000);
              })
              .catch(() => {});
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      {children}
    </div>
  );
}

export function MarkdownCodeBlock({
  language,
  code,
  components: { Pre, Code },
}: SyntaxHighlighterProps) {
  const {
    preferences: { appearance },
  } = useUserPreferences();
  const key = `${language}:${appearance}:${code}`;
  const [highlighted, setHighlighted] = useState<{
    key: string;
    tokens: ThemedToken[][];
  }>();
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void highlightCode(code, language, appearance)
        .then((tokens) => {
          if (current) setHighlighted({ key, tokens });
        })
        .catch(() => {});
    }, 80);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [code, language, appearance, key]);
  return (
    <CodeBlockFrame language={language} code={code}>
      <Pre>
        <Code>
          {highlighted?.key === key
            ? highlighted.tokens.map((line, index) => (
                <Fragment key={index}>
                  {index > 0 ? "\n" : null}
                  {line.map((token, column) => (
                    <span
                      key={column}
                      style={{
                        color: token.color,
                        fontStyle:
                          (token.fontStyle ?? 0) & 1 ? "italic" : undefined,
                        fontWeight:
                          (token.fontStyle ?? 0) & 2 ? 600 : undefined,
                        textDecoration:
                          (token.fontStyle ?? 0) & 4 ? "underline" : undefined,
                      }}
                    >
                      {token.content}
                    </span>
                  ))}
                </Fragment>
              ))
            : code}
        </Code>
      </Pre>
    </CodeBlockFrame>
  );
}
