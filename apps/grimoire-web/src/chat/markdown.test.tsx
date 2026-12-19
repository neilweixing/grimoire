// @vitest-environment happy-dom
import React, { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  AssistantRuntimeProvider,
  fromThreadMessageLike,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { I18nProvider } from "../i18n/i18n";
import { UserPreferencesProvider } from "../settings/preferences";
import { writeClipboardText } from "../desktop/clipboard";
import { renderMermaid } from "./render-mermaid";
import { ChatMessages } from "./chat-messages";
import { Markdown } from "./markdown";

vi.mock("../desktop/clipboard", () => ({ writeClipboardText: vi.fn() }));
vi.mock("./render-mermaid", () => ({ renderMermaid: vi.fn() }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const copy = vi.mocked(writeClipboardText);
const openLink = vi.fn();
const diagram = vi.mocked(renderMermaid);

function Text() {
  return (
    <MessagePrimitive.Root>
      <MessagePrimitive.Parts components={{ Text: Markdown }} />
    </MessagePrimitive.Root>
  );
}
function Fixture({
  text,
  running = false,
  language = "zh",
  appearance = "light",
}: {
  text: string;
  running?: boolean;
  language?: "zh" | "en";
  appearance?: "light" | "dark";
}) {
  const messages = useMemo(() => {
    const status = running
      ? { type: "running" as const }
      : { type: "complete" as const, reason: "stop" as const };
    return [
      fromThreadMessageLike(
        {
          id: "markdown",
          role: "assistant",
          content: [{ type: "text", text }],
          status,
        },
        "markdown",
        status,
      ),
    ];
  }, [text, running]);
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: running,
    onNew: async () => {},
  });
  return (
    <UserPreferencesProvider
      key={`${language}:${appearance}`}
      initial={{
        failed: false,
        preferences: {
          language,
          appearance,
          ignoreCertificateErrors: false,
          cacheCleanupDays: 7,
          defaultPermissionMode: "workspace",
        },
      }}
    >
      <I18nProvider>
        <AssistantRuntimeProvider runtime={runtime}>
          <ThreadPrimitive.Root>
            <ChatMessages className="messages" onOpenLink={openLink}>
              <ThreadPrimitive.Messages
                components={{ AssistantMessage: Text, UserMessage: () => null }}
              />
            </ChatMessages>
          </ThreadPrimitive.Root>
        </AssistantRuntimeProvider>
      </I18nProvider>
    </UserPreferencesProvider>
  );
}
let root: Root | undefined;
let container: HTMLDivElement;
async function render(
  text: string,
  options: Omit<React.ComponentProps<typeof Fixture>, "text"> = {},
) {
  if (!root) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(<Fixture text={text} {...options} />));
}
async function waitFor(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {});
    check();
  });
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.resetAllMocks();
});

it.each(["zh", "en"] as const)(
  "copies only raw fenced code in %s, including Unicode and trailing newlines",
  async (language) => {
    copy.mockResolvedValue(undefined);
    const code = 'const message = "你好";\n  console.log(message);\n';
    await render(
      `Before.\n\n\`\`\`js\n${code}\`\`\`\n\nAfter with \`inline\` code.`,
      { language },
    );
    const block = container.querySelector("[data-code-block]")!;
    expect(block.querySelector("pre code")?.textContent).toBe(code);
    expect(container.querySelectorAll("[data-code-block]")).toHaveLength(1);
    const button = block.querySelector("button")!;
    expect(button.closest("pre")).toBeNull();
    expect(block.contains(block.querySelector("pre"))).toBe(true);
    expect(button.getAttribute("aria-label")).toBe(
      language === "zh" ? "复制代码" : "Copy code",
    );
    await act(async () => button.click());
    expect(copy).toHaveBeenCalledExactlyOnceWith(code);
    expect(button.dataset.copied).toBe("true");
    await render("```js\nconst changed = true;\n```", { language });
    expect(container.querySelector("[data-copied]")).toBeNull();
  },
);

it("keeps failed clipboard writes retryable without showing copied feedback", async () => {
  copy
    .mockRejectedValueOnce(new Error("denied"))
    .mockResolvedValueOnce(undefined);
  await render("```\nno language\n```");
  const button = container.querySelector("button")!;
  await act(async () => button.click());
  expect(button.dataset.copied).toBeUndefined();
  await act(async () => button.click());
  expect(button.dataset.copied).toBe("true");
  expect(copy).toHaveBeenLastCalledWith("no language\n");
});

it("renders GFM tables, task lists, footnotes, and math without treating prices or fenced code as formulas", async () => {
  await render(
    String.raw`Price $5 and $7. Math $x^2$ and \(y^2\).

\[
\frac{a}{b}
\]

| Key | Value |
| --- | --- |
| ~~old~~ | current |

- [x] Complete

Note[^a]

[^a]: Footnote text.

` + "```text\n$x$ and \\(y\\)\n```",
  );
  expect(container.querySelectorAll(".katex")).toHaveLength(3);
  expect(container.querySelector(".katex-display")).not.toBeNull();
  expect(container.textContent).toContain("Price $5 and $7.");
  expect(container.querySelector("pre code")?.textContent).toBe(
    "$x$ and \\(y\\)\n",
  );
  expect(container.querySelector("table td del")?.textContent).toBe("old");
  expect(
    container.querySelector<HTMLInputElement>('input[type="checkbox"]')
      ?.checked,
  ).toBe(true);
  expect(container.querySelector("[data-footnotes]")?.textContent).toContain(
    "Footnote text.",
  );
  for (const link of container.querySelectorAll<HTMLAnchorElement>(
    'a[href^="#"]',
  )) {
    expect(
      container.querySelector(`[id="${link.hash.slice(1)}"]`),
    ).not.toBeNull();
  }
  const reference = container.querySelector("[data-footnote-ref]")!;
  expect(
    container.querySelector(
      `[id="${reference.getAttribute("aria-describedby")}"]`,
    ),
  ).not.toBeNull();
});

it("shows only side-by-side diff panes and copies the complete patch", async () => {
  copy.mockResolvedValue(undefined);
  const patch =
    "--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-const active = false;\n+const active = true;\n";
  await render(`\`\`\`diff\n${patch}\`\`\``);
  const before = container.querySelector('[data-diff-side="before"]')!;
  const after = container.querySelector('[data-diff-side="after"]')!;
  expect(before.textContent).toContain("const active = false;");
  expect(before.textContent).not.toContain("const active = true;");
  expect(after.textContent).toContain("const active = true;");
  expect(after.textContent).not.toContain("const active = false;");
  expect(before.querySelector('[tabindex="0"]')).not.toBeNull();
  expect(container.querySelectorAll("button")).toHaveLength(1);
  await act(async () =>
    container.querySelector<HTMLButtonElement>("button")!.click(),
  );
  expect(copy).toHaveBeenCalledWith(patch);
});

it("supports safe HTML while dropping scripts, event attributes, styles, and unsafe links", async () => {
  await render(
    '<details open><summary>Details</summary><b>Readable</b><script>alert(1)</script><img src="x" onerror="alert(1)" style="position:fixed"><a href="javascript:alert(1)">Unsafe</a><iframe src="https://example.com"></iframe></details>',
  );
  expect(container.querySelector("details summary")?.textContent).toBe(
    "Details",
  );
  expect(container.querySelector("b")?.textContent).toBe("Readable");
  expect(
    container.querySelector("script, iframe, [onerror], [style] "),
  ).toBeNull();
  expect(container.querySelector("a")?.getAttribute("href")).toBeNull();
});

it("renders Mermaid after streaming, preserves its source, and copies that source", async () => {
  diagram.mockResolvedValue(
    '<svg xmlns="http://www.w3.org/2000/svg"><text>Result</text></svg>',
  );
  copy.mockResolvedValue(undefined);
  const code = "graph TD\nA --> B\n";
  const markdown = `\`\`\`mermaid\n${code}\`\`\``;
  await render(markdown, { running: true });
  expect(diagram).not.toHaveBeenCalled();
  expect(container.querySelector("svg text")).toBeNull();
  await render(markdown);
  await waitFor(() =>
    expect(container.querySelector('[role="img"] svg text')?.textContent).toBe(
      "Result",
    ),
  );
  expect(diagram).toHaveBeenCalledWith(expect.any(String), code, "light");
  expect(container.querySelector("details pre code")?.textContent).toBe(code);
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>("[data-code-block] button")!
      .click(),
  );
  expect(copy).toHaveBeenCalledWith(code);
});

it("falls back to source on a Mermaid error and passes the selected dark appearance", async () => {
  diagram.mockRejectedValue(new Error("invalid diagram"));
  await render("```mermaid\ninvalid\n```", {
    language: "en",
    appearance: "dark",
  });
  await waitFor(() =>
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Unable to render",
    ),
  );
  expect(container.querySelector("pre code")?.textContent).toBe("invalid\n");
  expect(diagram).toHaveBeenCalledWith(expect.any(String), "invalid\n", "dark");
});

it("ignores late diagram responses after the source changes", async () => {
  let finish!: (svg: string) => void;
  diagram
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce("<svg><text>New</text></svg>");
  await render("```mermaid\ngraph TD\nA-->B\n```");
  await waitFor(() => expect(diagram).toHaveBeenCalledOnce());
  await render("```mermaid\ngraph TD\nB-->C\n```");
  await waitFor(() =>
    expect(container.querySelector('[role="img"] text')?.textContent).toBe(
      "New",
    ),
  );
  await act(async () => finish("<svg><text>Old</text></svg>"));
  expect(container.querySelector('[role="img"] text')?.textContent).toBe("New");
});

it("opens and copies the target of a formatted Markdown link from its context menu", async () => {
  const openWebUrl = vi.fn(async () => {});
  vi.stubGlobal("grimoireDesktop", { app: { openWebUrl } });
  try {
    const url = "https://example.org/docs?q=hello#part";
    await render("[**Documentation**](" + url + ") [Local](#top)");
    const items = () => [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ];
    const context = async (target: Element) => {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
      });
      await act(async () => {
        target.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    expect(await context(container.querySelector('a[href^="#"]')!)).toBe(false);
    expect(items()).toHaveLength(0);
    const label = container.querySelector("a strong")!;
    expect(await context(label)).toBe(true);
    expect(items()).toHaveLength(2);
    await act(async () => items()[0]!.click());
    expect(openWebUrl).toHaveBeenCalledExactlyOnceWith(url);
    expect(items()).toHaveLength(0);
    expect(await context(container.querySelector("a strong")!)).toBe(true);
    await act(async () => items()[1]!.click());
    expect(copy).toHaveBeenCalledExactlyOnceWith(url);
    expect(items()).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("opens a web link in a separate tab without access to the chat window", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    await render("[Example](https://example.org/)", { language: "en" });
    await act(async () => {
      container
        .querySelector("a")!
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
    });
    await act(async () =>
      document.querySelector<HTMLElement>('[role="menuitem"]')!.click(),
    );
    expect(open).toHaveBeenCalledWith(
      "https://example.org/",
      "_blank",
      "noopener,noreferrer",
    );
  } finally {
    open.mockRestore();
  }
});

it("opens the formatted link in the drawer only on a plain primary click", async () => {
  await render("[**Docs**](https://example.org/guide#intro)");
  const label = container.querySelector("a strong")!;
  const click = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  await act(async () => {
    label.dispatchEvent(click);
  });
  expect(click.defaultPrevented).toBe(true);
  expect(openLink).toHaveBeenCalledExactlyOnceWith(
    "https://example.org/guide#intro",
  );
  expect(document.querySelector('[role="menu"]')).toBeNull();
});
