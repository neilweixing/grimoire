import { useMemo, type MouseEvent } from "react";
import {
  AssistantRuntimeProvider,
  fromThreadMessageLike,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import {
  MarkdownTextPrimitive,
  normalizeMathDelimiters,
  escapeCurrencyDollars,
} from "@assistant-ui/react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { MarkdownCodeBlock } from "./code-block";
import { MermaidCodeBlock } from "./mermaid-code-block";
import { DiffCodeBlock } from "./diff-code-block";
import { rehypeMarkdownAnchors } from "./markdown-anchors";

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
};
export const markdownPlugins = {
  remarkPlugins: [remarkGfm, remarkMath],
  rehypePlugins: [
    rehypeRaw,
    [rehypeSanitize, schema],
    rehypeMarkdownAnchors,
    [rehypeKatex, { trust: false, strict: "ignore", maxExpand: 1000 }],
  ],
  preprocess: (text: string) =>
    escapeCurrencyDollars(normalizeMathDelimiters(text)),
} satisfies Pick<
  import("@assistant-ui/react-markdown").MarkdownTextPrimitiveProps,
  "remarkPlugins" | "rehypePlugins" | "preprocess"
>;

const markdownClassName =
  "markdown [&_img]:max-w-full [&_img]:h-auto [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_.katex-display]:py-[4px] text-[length:var(--font-size-conversation)] leading-[var(--line-height-conversation)] text-ink [overflow-wrap:anywhere] [&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-[12px] [&_p]:ml-0 [&_p:first-child]:mt-0 [&_strong]:text-ink [&_strong]:font-semibold [&_h1]:text-[24px] [&_h1]:leading-[32px] [&_h1]:font-semibold [&_h1]:text-ink [&_h2]:text-[20px] [&_h2]:leading-[28px] [&_h2]:font-semibold [&_h2]:text-ink [&_h3]:text-[18px] [&_h3]:leading-[26px] [&_h3]:font-semibold [&_h3]:text-ink [&_a]:[color:var(--theme-link,_#605347)] [&_ul]:pl-[22px] [&_ol]:pl-[22px] [&_code]:font-mono [&_code]:text-[length:var(--font-size-code)] [&_code]:[background:var(--theme-code,_#f3ede8)] [&_code]:pt-[2px] [&_code]:pr-[5px] [&_code]:pb-[2px] [&_code]:pl-[5px] [&_code]:rounded-[4px] [&_pre]:pt-[18px] [&_pre]:pr-[18px] [&_pre]:pb-[18px] [&_pre]:pl-[18px] [&_pre]:[background:var(--theme-code,_#f4efeb)] [&_pre]:m-0 [&_pre]:overflow-x-auto [&_pre]:leading-[20px] [&_pre_code]:pt-0 [&_pre_code]:pr-0 [&_pre_code]:pb-0 [&_pre_code]:pl-0 [&_pre_code]:bg-transparent [&_table]:block [&_table]:overflow-x-auto [&_table]:w-full [&_table]:[border-spacing:0] [&_table]:[border-collapse:collapse] [&_table]:mt-[20px] [&_table]:mr-0 [&_table]:mb-[20px] [&_table]:ml-0 [&_table]:[font-size:inherit] [&_th]:pt-[9px] [&_th]:pr-[12px] [&_th]:pb-[9px] [&_th]:pl-[12px] [&_th]:[border:1px_solid_var(--theme-border,_#eae0d7)] [&_th]:text-left [&_th]:whitespace-nowrap [&_th]:font-medium [&_th]:[background:var(--theme-table,_#f5f0ec)] [&_th]:text-ink [&_td]:pt-[9px] [&_td]:pr-[12px] [&_td]:pb-[9px] [&_td]:pl-[12px] [&_td]:[border:1px_solid_var(--theme-border,_#eae0d7)] [&_td]:text-left [&_td]:whitespace-nowrap";

function MarkdownView({ smooth }: { smooth: boolean }) {
  return (
    <MarkdownTextPrimitive
      className={markdownClassName}
      components={{ SyntaxHighlighter: MarkdownCodeBlock }}
      componentsByLanguage={{
        mermaid: { SyntaxHighlighter: MermaidCodeBlock },
        diff: { SyntaxHighlighter: DiffCodeBlock },
        patch: { SyntaxHighlighter: DiffCodeBlock },
      }}
      {...markdownPlugins}
      smooth={smooth ? { drainMs: 150, minCommitMs: 32 } : false}
      defer={smooth}
    />
  );
}

export function Markdown() {
  return <MarkdownView smooth />;
}

function StaticMarkdownText() {
  return <MarkdownView smooth={false} />;
}

function StaticMarkdownMessage() {
  return (
    <MessagePrimitive.Root>
      <MessagePrimitive.Parts components={{ Text: StaticMarkdownText }} />
    </MessagePrimitive.Root>
  );
}

export function StaticMarkdown({
  text,
  onOpenLink,
  onOpenRelativeLink,
}: {
  text: string;
  onOpenLink?: (url: string) => void;
  onOpenRelativeLink?: (href: string) => void;
}) {
  const messages = useMemo(() => {
    const status = { type: "complete" as const, reason: "stop" as const };
    return [
      fromThreadMessageLike(
        {
          id: "static-markdown",
          role: "assistant",
          content: [{ type: "text", text }],
          status,
        },
        "static-markdown",
        status,
      ),
    ];
  }, [text]);
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
  });

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const anchor =
      event.target instanceof Element ? event.target.closest("a") : null;
    if (!anchor) return;
    const rawHref = anchor.getAttribute("href")?.trim();
    if (!rawHref || rawHref.startsWith("#")) return;
    if (/^https?:\/\//i.test(rawHref)) {
      let url: URL;
      try {
        url = new URL(rawHref);
      } catch {
        event.preventDefault();
        return;
      }
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username ||
        url.password
      ) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      if (onOpenLink) onOpenLink(url.href);
      else window.open(url.href, "_blank", "noopener,noreferrer");
      return;
    }
    // Block any other scheme or relative URL from navigating the app window.
    event.preventDefault();
    if (
      !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(rawHref) &&
      !rawHref.startsWith("//")
    ) {
      onOpenRelativeLink?.(rawHref);
    }
  };

  return (
    <div onClick={handleClick}>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages
            components={{
              AssistantMessage: StaticMarkdownMessage,
              UserMessage: () => null,
            }}
          />
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </div>
  );
}
