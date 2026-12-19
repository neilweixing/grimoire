import { useState, type PropsWithChildren, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Copy, ExternalLink } from "lucide-react";
import { writeClipboardText } from "../desktop/clipboard";
import { useI18n } from "../i18n/i18n";
import * as Menu from "../shared/ui/menu";

type LinkTarget = {
  anchor: HTMLAnchorElement;
  url: string;
  x: number;
  y: number;
};

export function ChatMessages({
  children,
  className,
  onOpenLink,
}: PropsWithChildren<{
  className: string;
  onOpenLink: (url: string) => void;
}>) {
  const { t } = useI18n();
  const [link, setLink] = useState<LinkTarget>();
  const [failed, setFailed] = useState(false);
  const openWebUrl = window.grimoireDesktop?.app?.openWebUrl;

  function handleLink(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      (event.type === "click" &&
        (event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey))
    )
      return;
    const anchor =
      event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (
      !(anchor instanceof HTMLAnchorElement) ||
      !event.currentTarget.contains(anchor)
    )
      return;
    const href = anchor.getAttribute("href")?.trim();
    if (
      !href ||
      !/^https?:\/\//i.test(href) ||
      !["https:", "http:"].includes(anchor.protocol) ||
      anchor.username ||
      anchor.password
    )
      return;
    event.preventDefault();
    if (event.type === "click") {
      onOpenLink(anchor.href);
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const keyboard = !event.clientX && !event.clientY;
    setFailed(false);
    setLink({
      anchor,
      url: anchor.href,
      x: keyboard ? rect.left : event.clientX,
      y: keyboard ? rect.bottom : event.clientY,
    });
  }

  async function select(event: Event, action: "open" | "copy") {
    event.preventDefault();
    if (!link) return;
    try {
      if (action === "copy") await writeClipboardText(link.url);
      else if (openWebUrl) await openWebUrl(link.url);
      else window.open(link.url, "_blank", "noopener,noreferrer");
      setLink(undefined);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className={className} onClick={handleLink} onContextMenu={handleLink}>
      {children}
      {link &&
        createPortal(
          <Menu.Root
            open
            modal={false}
            onOpenChange={(open) => {
              if (!open) setLink(undefined);
            }}
          >
            <Menu.Trigger
              tabIndex={-1}
              aria-hidden
              className="pointer-events-none fixed size-0 border-0 p-0"
              style={{ left: link.x, top: link.y }}
            />
            <Menu.Content
              side="bottom"
              align="start"
              sideOffset={2}
              collisionBoundary={link.anchor.closest(".thread") ?? undefined}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onEscapeKeyDown={() => link.anchor.focus({ preventScroll: true })}
            >
              <Menu.Item onSelect={(event) => void select(event, "open")}>
                <ExternalLink size={15} />
                {t(openWebUrl ? "openDefaultBrowser" : "openLinkTab")}
              </Menu.Item>
              <Menu.Item onSelect={(event) => void select(event, "copy")}>
                <Copy size={15} />
                {t("copyLink")}
              </Menu.Item>
              {failed && (
                <p role="alert" className="px-3 py-1 text-xs text-muted">
                  {t("linkActionFailed")}
                </p>
              )}
            </Menu.Content>
          </Menu.Root>,
          document.body,
        )}
    </div>
  );
}
