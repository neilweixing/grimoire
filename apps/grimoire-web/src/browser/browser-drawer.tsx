import type { BrowserState, BrowserCommand } from "@grimoire/core";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Globe,
  LoaderCircle,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { normalizeBrowserUrl } from "./browser-url";

const empty: BrowserState = {
  url: "",
  title: "",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: false,
  errorCode: "",
  ignoreCertificateErrors: false,
};

export function BrowserTopbar({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle(): void;
}) {
  const { t } = useI18n();
  return (
    <header
      className={
        "topbar [html[data-desktop=macos]_&]:[-webkit-app-region:drag] [html[data-desktop=macos]_&]:select-none h-[48px] shrink-0 flex items-center justify-between [border-bottom:1px_solid_var(--theme-border,_#f2ece7)] pt-0 pr-[20px] pb-0 pl-[20px] gap-[10px] [@media_(max-width:_1000px)]:pt-0 [@media_(max-width:_1000px)]:pr-[23px] [@media_(max-width:_1000px)]:pb-0 [@media_(max-width:_1000px)]:pl-[23px] [@media_(max-width:_759px)]:h-[48px] [@media_(max-width:_759px)]:pt-0 [@media_(max-width:_759px)]:pr-[17px] [@media_(max-width:_759px)]:pb-0 [@media_(max-width:_759px)]:pl-[17px]"
      }
    >
      <div
        className={"topbar-drag flex-1 [align-self:stretch] min-w-0"}
        aria-hidden="true"
      />
      {!open && (
        <button
          type="button"
          className={`icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] browser-toggle [&.active]:bg-accent-soft [&.active]:text-accent ${open ? "active" : ""}`}
          onClick={onToggle}
          aria-label={t(open ? "closeBrowser" : "openBrowser")}
          title={t(open ? "closeBrowser" : "openBrowser")}
          aria-expanded={open}
          aria-controls="browser-drawer"
        >
          {open ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}
        </button>
      )}
    </header>
  );
}

export function BrowserDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose(): void;
}) {
  const { t } = useI18n();
  const bridge = window.grimoireDesktop?.browser;
  const [state, setState] = useState<BrowserState>(empty);
  const [address, setAddress] = useState("");
  const [inputError, setInputError] = useState(false);
  const [width, setWidth] = useState<number | undefined>(() => {
    try {
      const value = Number(localStorage.getItem("grimoire.browser.width"));
      return Number.isFinite(value) && value >= 320 ? value : undefined;
    } catch {
      return undefined;
    }
  });
  const [resizing, setResizing] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const syncBounds = useCallback(() => {
    if (!bridge) return;
    const box = viewport.current?.getBoundingClientRect();
    void bridge
      .command({
        action: "bounds",
        visible: Boolean(
          open &&
          state.url &&
          !resizing &&
          box?.width &&
          !document.querySelector("dialog[open]"),
        ),
        ...(box
          ? {
              bounds: {
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
              },
            }
          : {}),
      })
      .catch(() => {});
  }, [bridge, open, state.url, resizing]);
  const resizeTo = (value: number) => {
    const sidebar =
      document
        .querySelector(
          ".app-shell.sidebar-open .sidebar, .app-shell.sidebar-closed .sidebar-rail",
        )
        ?.getBoundingClientRect().width ?? 72;
    const chatMinimum =
      Number.parseFloat(
        getComputedStyle(
          panel.current?.closest(".app-shell") ?? document.documentElement,
        ).getPropertyValue("--chat-min-width"),
      ) || 360;
    const maximum =
      window.innerWidth <= 759
        ? window.innerWidth -
          (document.documentElement.dataset.desktop ? 144 : 72)
        : Math.max(280, window.innerWidth - sidebar - chatMinimum);
    setWidth(Math.max(Math.min(280, maximum), Math.min(maximum, value)));
  };
  useEffect(() => {
    if (width === undefined) return;
    try {
      localStorage.setItem("grimoire.browser.width", String(width));
    } catch {}
  }, [width]);
  useEffect(() => {
    if (open) addressInput.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    const update = (next: BrowserState) => {
      if (active) setState(next);
    };
    const unsubscribe = bridge.onState(update);
    void bridge
      .command({ action: "state" })
      .then(update)
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe();
      void bridge.command({ action: "bounds", visible: false }).catch(() => {});
    };
  }, [bridge]);
  useEffect(() => {
    setAddress(state.url);
  }, [state.url]);
  useEffect(() => {
    syncBounds();
    if (!open) return;
    const resize = new ResizeObserver(syncBounds);
    if (viewport.current) resize.observe(viewport.current);
    let scheduled = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(scheduled);
      scheduled = requestAnimationFrame(syncBounds);
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["open"],
      subtree: true,
      childList: true,
    });
    window.addEventListener("resize", syncBounds);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]"))
        close.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      resize.disconnect();
      observer.disconnect();
      cancelAnimationFrame(scheduled);
      window.removeEventListener("resize", syncBounds);
      window.removeEventListener("keydown", escape);
    };
  }, [open, syncBounds]);

  const command = async (action: BrowserCommand["action"]) => {
    if (bridge) {
      try {
        setState(await bridge.command({ action }));
      } catch {
        setState((current) => ({ ...current, error: true }));
      }
    } else if (action === "clear") setState(empty);
    else if (action === "reload" && frame.current)
      frame.current.src = state.url;
  };
  const navigate = async (event: FormEvent) => {
    event.preventDefault();
    let url;
    try {
      url = normalizeBrowserUrl(address);
    } catch {
      setInputError(true);
      return;
    }
    setInputError(false);
    setAddress(url);
    if (bridge) {
      try {
        setState(await bridge.command({ action: "navigate", url }));
      } catch {
        setState((current) => ({ ...current, url, error: true }));
      }
    } else setState({ ...empty, url, title: new URL(url).hostname });
  };
  if (!open) return null;
  return (
    <aside
      ref={panel}
      style={{ width }}
      className={`browser-drawer relative flex flex-col shrink-0 w-[min(48vw,_700px)] min-w-[280px] h-full bg-surface [border-left:1px_solid_var(--border)] overflow-hidden [@media_(max-width:_759px)]:absolute [@media_(max-width:_759px)]:top-0 [@media_(max-width:_759px)]:right-0 [@media_(max-width:_759px)]:bottom-0 [@media_(max-width:_759px)]:z-[24] [@media_(max-width:_759px)]:w-[min(700px,_calc(100%_-_72px))] [@media_(max-width:_759px)]:min-w-0 [@media_(max-width:_759px)]:[box-shadow:-12px_0_40px_var(--theme-shadow,_#4038300d)] [@media_(max-width:_759px)]:[html[data-desktop=macos]_&]:max-w-[calc(100%_-_144px)] [&.is-resizing_.browser-resize-handle]:[background:var(--theme-focus,_#a65f4320)] [&.is-resizing]:select-none [&.is-resizing_iframe]:pointer-events-none ${resizing ? "is-resizing" : ""}`}
      id="browser-drawer"
      aria-label={t("builtInBrowser")}
    >
      <div
        className={
          "browser-resize-handle absolute top-0 bottom-0 left-0 w-[8px] z-[3] cursor-col-resize [touch-action:none] [-webkit-app-region:no-drag] [&:hover]:[background:var(--theme-focus,_#a65f4320)] [&:focus-visible]:[background:var(--theme-focus,_#a65f4320)]"
        }
        role="separator"
        aria-label={t("resizeBrowser")}
        aria-orientation="vertical"
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            x: event.clientX,
            width: panel.current?.getBoundingClientRect().width ?? 500,
          };
          setResizing(true);
        }}
        onPointerMove={(event) => {
          if (drag.current)
            resizeTo(drag.current.width + drag.current.x - event.clientX);
        }}
        onPointerUp={(event) => {
          drag.current = null;
          setResizing(false);
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          setResizing(false);
        }}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          resizeTo(
            (panel.current?.getBoundingClientRect().width ?? 500) +
              (event.key === "ArrowLeft" ? 24 : -24),
          );
        }}
      />
      <div
        className={
          "browser-tabbar flex items-center gap-[5px] h-[48px] min-h-[48px] pt-[6px] pr-[9px] pb-[6px] pl-[9px] [border-bottom:1px_solid_var(--border)]"
        }
      >
        <div
          className={
            "browser-tab flex items-center gap-[8px] min-w-0 max-w-[260px] h-[34px] pt-0 pr-[9px] pb-0 pl-[9px] rounded-[8px] text-ink bg-sidebar text-[12px] [&_>_span]:overflow-hidden [&_>_span]:text-ellipsis [&_>_span]:whitespace-nowrap [&_>_svg]:shrink-0 [&_.icon-button]:w-[22px] [&_.icon-button]:h-[22px] [&_.icon-button]:ml-[4px]"
          }
          title={state.title || t("newBrowserTab")}
        >
          <Globe size={14} />
          <span>{state.title || t("newBrowserTab")}</span>
          {state.url && (
            <button
              type="button"
              className={
                "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
              }
              aria-label={t("closeBrowserTab")}
              onClick={() => void command("clear")}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
          }
          title={t("newBrowserTab")}
          aria-label={t("newBrowserTab")}
          onClick={() => void command("clear")}
        >
          <Plus size={17} />
        </button>
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)] browser-drawer-close ml-auto"
          }
          title={t("closeBrowser")}
          aria-label={t("closeBrowser")}
          onClick={onClose}
        >
          <PanelRightClose size={18} />
        </button>
      </div>
      {state.url && (
        <div
          className={
            "browser-navigation flex items-center gap-[3px] min-h-[46px] pt-[6px] pr-[9px] pb-[6px] pl-[9px] [border-bottom:1px_solid_var(--border)] [&_>_.icon-button]:w-[26px] [&_>_.icon-button]:h-[30px] [&_form]:flex [&_form]:items-center [&_form]:flex-1 [&_form]:min-w-0 [&_form]:h-[32px] [&_form]:pl-[10px] [&_form]:rounded-[8px] [&_form]:bg-sidebar [&_input]:flex-1 [&_input]:w-0 [&_input]:min-w-0 [&_input]:[border:0] [&_input]:[outline:none] [&_input]:text-ink [&_input]:bg-transparent [&_input]:text-[12px] [&_input:focus-visible]:[outline:none]"
          }
        >
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("browserBack")}
            title={t("browserBack")}
            disabled={!state.canGoBack}
            onClick={() => void command("back")}
          >
            <ArrowLeft size={16} />
          </button>
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("browserForward")}
            title={t("browserForward")}
            disabled={!state.canGoForward}
            onClick={() => void command("forward")}
          >
            <ArrowRight size={16} />
          </button>
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("browserReload")}
            title={t("browserReload")}
            onClick={() => void command("reload")}
          >
            {state.loading ? (
              <LoaderCircle
                size={15}
                className={"spin animate-grimoire-spin"}
              />
            ) : (
              <RotateCw size={15} />
            )}
          </button>
          <form onSubmit={(event) => void navigate(event)}>
            <input
              ref={addressInput}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              aria-label={t("browserAddress")}
              spellCheck={false}
              autoCapitalize="none"
            />
            <button
              type="submit"
              className={
                "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
              }
              aria-label={t("openUrl")}
            >
              <ArrowUpRight size={15} />
            </button>
          </form>
        </div>
      )}
      {inputError && (
        <p
          className={
            "browser-input-error mt-0 mr-0 mb-0 ml-0 pt-[10px] pr-[15px] pb-[10px] pl-[15px] [color:var(--theme-danger,_#a05f45)] text-[12px]"
          }
          role="alert"
        >
          {t("invalidBrowserUrl")}
        </p>
      )}
      <div
        ref={viewport}
        className={
          "browser-viewport relative flex-1 min-h-0 ml-[8px] [&_>_iframe]:w-full [&_>_iframe]:h-full [&_>_iframe]:[border:0] [&_>_iframe]:[background:var(--theme-panel,_white)]"
        }
      >
        {!state.url ? (
          <div
            className={
              "browser-new-tab flex flex-col items-center gap-[20px] pt-[clamp(100px,_20vh,_210px)] pr-[28px] pb-[32px] pl-[28px] [&_>_p]:mt-0 [&_>_p]:mr-0 [&_>_p]:mb-0 [&_>_p]:ml-0 [&_>_p]:text-muted [&_>_p]:text-[11px]"
            }
          >
            <div className={"browser-home-mark text-accent opacity-[0.7]"}>
              <Globe size={30} strokeWidth={1.3} />
            </div>
            <form
              className={
                "browser-search [&_input]:flex-1 [&_input]:w-0 [&_input]:min-w-0 [&_input]:[border:0] [&_input]:[outline:none] [&_input]:text-ink [&_input]:bg-transparent [&_input]:text-[13px] [&_input:focus-visible]:[outline:none] flex items-center gap-[12px] w-full max-w-[540px] min-h-[48px] pt-[5px] pr-[9px] pb-[5px] pl-[17px] [border:1px_solid_var(--border)] rounded-[26px] text-muted bg-sidebar [&:focus-within]:border-accent-border [&:focus-within]:[box-shadow:0_0_0_3px_var(--theme-focus,_#a65f4308)] [&_input::placeholder]:text-muted"
              }
              onSubmit={(event) => void navigate(event)}
            >
              <Search size={18} />
              <input
                ref={addressInput}
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setInputError(false);
                }}
                aria-label={t("browserAddress")}
                placeholder={t("browserSearchPlaceholder")}
                spellCheck={false}
                autoCapitalize="none"
              />
              <button
                type="submit"
                className={
                  "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                }
                aria-label={t("openUrl")}
                disabled={!address.trim()}
              >
                <ArrowRight size={18} />
              </button>
            </form>
          </div>
        ) : state.error ? (
          <div
            className={
              "browser-page-error flex flex-col items-center justify-center gap-[15px] h-full pt-[24px] pr-[24px] pb-[24px] pl-[24px] text-text text-center text-[13px]"
            }
          >
            <Globe size={28} />
            <p>
              {t(
                state.errorCode.includes("CERT_")
                  ? "browserCertificateFailed"
                  : "browserLoadFailed",
              )}
            </p>
            {state.errorCode && <code>{state.errorCode}</code>}
            <button
              type="button"
              className={
                "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
              }
              onClick={() => void command("reload")}
            >
              {t("browserReload")}
            </button>
          </div>
        ) : !bridge ? (
          <iframe
            ref={frame}
            src={state.url}
            title={t("builtInBrowser")}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
          />
        ) : null}
      </div>
    </aside>
  );
}
