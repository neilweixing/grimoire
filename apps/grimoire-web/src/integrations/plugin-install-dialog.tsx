import { useEffect, useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Search, X } from "lucide-react";
import type { PluginLookup } from "@grimoire/core";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";

export function PluginInstallDialog({
  onClose,
  onInstall,
}: {
  onClose: () => void;
  onInstall: (source: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [source, setSource] = useState("");
  const [result, setResult] = useState<PluginLookup>();
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    element?.showModal();
    field.current?.focus({ preventScroll: true });
    return () => {
      request.current?.abort();
      element?.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (installing || checking || !source.trim()) return;
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setResult(undefined);
    setError("");
    setChecking(true);
    try {
      const next = await api<PluginLookup>(
        `/plugins/lookup?${new URLSearchParams({ source: source.trim() })}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) setResult(next);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : t("requestFailed"));
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  };
  const install = async () => {
    if (!result?.found || checking || installing) return;
    setInstalling(true);
    setError("");
    try {
      await onInstall(result.source);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("requestFailed"));
    } finally {
      setInstalling(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className={
        "project-dialog [&_.folder-path-control_input]:flex-1 [&_.folder-path-control_input]:min-w-0 [&_.folder-path-control_input]:mt-0 w-[520px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] pt-0 pr-0 pb-0 pl-0 overflow-y-auto [border:1px_solid_var(--border)] rounded-[18px] bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)] [&_header]:flex [&_header]:items-center [&_header]:justify-between [&_h2]:mt-[20px] [&_h2]:mr-0 [&_h2]:mb-[8px] [&_h2]:ml-0 [&_h2]:text-ink [&_h2]:text-[22px] [&_h2]:[font-weight:550] [&_label]:block [&_label]:mt-[18px] [&_label]:text-[12px] [&_label]:text-ink [&_input]:block [&_input]:w-full [&_input]:mt-[9px] [&_input]:pt-[11px] [&_input]:pr-[12px] [&_input]:pb-[11px] [&_input]:pl-[12px] [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[8px] [&_input]:bg-canvas [&_input]:text-ink [&_input]:text-[12px] [&_.field-hint]:mt-[9px] [&_.field-hint]:mr-0 [&_.field-hint]:mb-[22px] [&_.field-hint]:ml-0 [&_footer]:flex [&_footer]:justify-end [&_footer]:gap-[9px] [&_footer]:[border-top:1px_solid_var(--border)] [&_footer]:pt-[19px] plugin-install-dialog [&_h2]:mt-0 [&_h2]:mr-0 [&_h2]:mb-0 [&_h2]:ml-0 [&_h2]:text-[20px] [&_h2]:leading-[28px] [&_h2]:font-semibold [&_label]:text-[14px] [&_label]:leading-[20px] [&_input]:text-[14px] [&_input]:leading-[20px] [&_button]:text-[14px] [&_button]:leading-[20px]"
      }
      aria-labelledby="plugin-install-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!installing) onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current && !installing) onClose();
      }}
    >
      <div
        className={
          "project-dialog-content pt-[26px] pr-[26px] pb-[26px] pl-[26px]"
        }
      >
        <header>
          <h2 id="plugin-install-title">{t("addPlugin")}</h2>
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("close")}
            disabled={installing}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <form onSubmit={(event) => void search(event)} aria-busy={checking}>
          <label htmlFor="plugin-install-source">{t("npmAddress")}</label>
          <div
            className={
              "plugin-lookup-field flex items-stretch gap-[8px] mt-[8px] [&_input]:flex-1 [&_input]:min-w-0 [&_input]:mt-0 [&_button]:shrink-0"
            }
          >
            <input
              id="plugin-install-source"
              ref={field}
              value={source}
              disabled={installing}
              maxLength={300}
              placeholder="npm:package / https://www.npmjs.com/package/…"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                request.current?.abort();
                setSource(event.target.value);
                setResult(undefined);
                setChecking(false);
                setError("");
              }}
            />
            <button
              className={
                "project-cancel pt-[10px] pr-[16px] pb-[10px] pl-[16px] [border:1px_solid_var(--border)] rounded-[8px] bg-transparent text-[12px]"
              }
              disabled={checking || installing || !source.trim()}
            >
              {checking ? (
                <LoaderCircle
                  size={16}
                  className={"spin animate-grimoire-spin"}
                />
              ) : (
                <Search size={16} />
              )}
              {t("search")}
            </button>
          </div>
        </form>
        <div
          className={
            "plugin-lookup-result mt-[16px] mr-0 mb-[16px] ml-0 text-[14px] leading-[20px] [overflow-wrap:anywhere] [&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_span]:block [&_span]:mt-[4px] [&_span]:text-muted [&_span]:text-[12px]"
          }
          aria-live="polite"
        >
          {result?.found && (
            <p>
              <strong>{result.name}</strong>
              <span>{result.version}</span>
            </p>
          )}
          {result && !result.found && <p>{t("pluginNotFound")}</p>}
          {error && (
            <p
              className={
                "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
              }
              role="alert"
            >
              {error}
            </p>
          )}
        </div>
        <footer>
          <button
            type="button"
            className={
              "project-cancel pt-[10px] pr-[16px] pb-[10px] pl-[16px] [border:1px_solid_var(--border)] rounded-[8px] bg-transparent text-[12px]"
            }
            disabled={installing}
            onClick={onClose}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            className={
              "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[11px] rounded-[6px]"
            }
            disabled={!result?.found || checking || installing}
            onClick={() => void install()}
          >
            {installing && (
              <LoaderCircle
                size={16}
                className={"spin animate-grimoire-spin"}
              />
            )}
            {t("installAndTrust")}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
