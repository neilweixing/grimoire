import { useEffect, useRef, useState } from "react";
import { ExternalLink, LoaderCircle } from "lucide-react";
import type { ProviderAuthStatus, ProviderLogin } from "@grimoire/core";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";

async function openLogin(url: string, popup?: Window) {
  try {
    const target = new URL(url);
    if (
      target.origin !== "https://auth.openai.com" ||
      target.username ||
      target.password ||
      !["/oauth/authorize", "/codex/device"].includes(target.pathname)
    )
      throw new Error("Invalid login URL.");
    if (window.grimoireDesktop?.app?.openAuthUrl)
      await window.grimoireDesktop.app.openAuthUrl(target.href);
    else if (popup && !popup.closed) popup.location.replace(target.href);
    else window.open(target.href, "_blank", "noopener,noreferrer");
  } catch (error) {
    popup?.close();
    throw error;
  }
}

export function CodexLogin({
  onAuthenticated,
  onBusyChange,
}: {
  onAuthenticated: (authenticated: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [changing, setChanging] = useState(false);
  const [login, setLogin] = useState<ProviderLogin>();
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const current = useRef<ProviderLogin | undefined>(undefined);
  const opened = useRef<string | undefined>(undefined);
  const popup = useRef<Window | undefined>(undefined);
  const closePopup = () => {
    popup.current?.close();
    popup.current = undefined;
  };
  const update = (value: ProviderLogin) => {
    current.current = value;
    setLogin(value);
  };
  const check = async () => {
    const status = await api<ProviderAuthStatus>("/provider-auth");
    if (mounted.current) {
      setAuthenticated(status.authenticated);
      onAuthenticated(status.authenticated);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void check()
      .catch(() => {
        if (mounted.current) setError(t("codexAuthFailed"));
      })
      .finally(() => {
        if (mounted.current) setLoading(false);
      });
    return () => {
      mounted.current = false;
      closePopup();
      const session = current.current;
      if (session?.status === "pending")
        void api(`/provider-auth/login/${session.id}`, {
          method: "DELETE",
        }).catch(() => {});
      onBusyChange(false);
    };
  }, []);
  const waiting = login?.status === "pending";
  const busy = loading || changing || waiting;
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);
  useEffect(() => {
    if (!waiting || !login.url || opened.current === login.id) return;
    opened.current = login.id;
    const reserved = popup.current;
    popup.current = undefined;
    if (
      !window.grimoireDesktop?.app?.openAuthUrl &&
      (!reserved || reserved.closed)
    ) {
      reserved?.close();
      setError(t("codexBrowserOpenFailed"));
      return;
    }
    void openLogin(login.url, reserved).catch(() => {
      if (mounted.current) setError(t("codexBrowserOpenFailed"));
    });
  }, [login?.id, login?.url, waiting]);
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api<ProviderLogin>(
          `/provider-auth/login/${login.id}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        update(next);
        if (next.status !== "pending") closePopup();
        if (next.status === "complete") {
          await check();
          setError("");
        }
        if (next.status === "failed" || next.status === "cancelled")
          setError(
            t(
              next.status === "failed"
                ? "codexLoginFailed"
                : "codexLoginCancelled",
            ),
          );
        if (next.status === "pending")
          timer = setTimeout(() => void poll(), 800);
      } catch {
        if (!controller.signal.aborted) {
          setError(t("codexAuthFailed"));
          timer = setTimeout(() => void poll(), 2000);
        }
      }
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [login?.id, waiting]);
  const action = async (run: () => Promise<void>) => {
    if (changing) return;
    setChanging(true);
    setError("");
    try {
      await run();
    } catch {
      if (mounted.current) setError(t("codexAuthFailed"));
    } finally {
      if (mounted.current) setChanging(false);
    }
  };
  const start = () =>
    void action(async () => {
      // Reserve a web tab during the click so the asynchronous OAuth URL can use it.
      if (!window.grimoireDesktop?.app?.openAuthUrl) {
        const reserved = window.open("about:blank", "_blank");
        if (reserved) {
          reserved.opener = null;
          popup.current = reserved;
        }
      }
      setCode("");
      setManual(false);
      try {
        const next = await api<ProviderLogin>("/provider-auth/login", {
          method: "POST",
          body: JSON.stringify({ method: "browser" }),
        });
        if (!mounted.current) {
          closePopup();
          await api(`/provider-auth/login/${next.id}`, { method: "DELETE" });
          return;
        }
        update(next);
      } catch (cause) {
        closePopup();
        throw cause;
      }
    });
  const submitCode = () =>
    void action(async () => {
      await api(`/provider-auth/login/${login!.id}/input`, {
        method: "POST",
        body: JSON.stringify({ promptId: login!.promptId, value: code }),
      });
      setCode("");
    });
  const button =
    "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-solid border-border bg-transparent px-3 py-1.5 text-[12px] leading-5 text-ink hover:bg-accent-soft disabled:opacity-50";
  const secondary =
    "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md bg-transparent px-1 py-1 text-[12px] leading-5 text-text hover:text-ink disabled:opacity-50";
  return (
    <div
      className="col-span-full min-w-0 space-y-2 text-[12px] leading-5 text-ink"
      aria-label={t("codexSubscription")}
    >
      {authenticated ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status">{t("codexSignedIn")}</span>
          <button
            type="button"
            disabled={busy}
            className={secondary}
            onClick={() =>
              void action(async () => {
                await api("/provider-auth", { method: "DELETE" });
                await check();
              })
            }
          >
            {t("codexSignOut")}
          </button>
        </div>
      ) : waiting ? (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span
              role="status"
              className="inline-flex min-h-8 items-center gap-1.5 text-text"
            >
              <LoaderCircle
                size={14}
                className="shrink-0 animate-grimoire-spin motion-reduce:animate-none"
              />
              {t("codexWaitingLogin")}
            </span>
            <button
              type="button"
              className={secondary}
              disabled={changing}
              onClick={() =>
                void action(async () => {
                  await api(`/provider-auth/login/${login.id}`, {
                    method: "DELETE",
                  });
                  closePopup();
                  update({ id: login.id, status: "cancelled" });
                  await check();
                })
              }
            >
              {t("cancel")}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {login.url && (
              <button
                type="button"
                className={secondary}
                disabled={changing}
                onClick={() => void action(() => openLogin(login.url!))}
              >
                <ExternalLink size={14} className="shrink-0" />
                {t("codexOpenLogin")}
              </button>
            )}
            {login.promptId && (
              <button
                type="button"
                className={secondary}
                aria-expanded={manual}
                onClick={() => setManual((value) => !value)}
              >
                {t("codexManualLogin")}
              </button>
            )}
          </div>
          {manual && login.promptId && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-[13px] leading-5">
                {t("codexAuthorizationCode")}
                <input
                  type="text"
                  autoComplete="off"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      if (code.trim() && !changing) submitCode();
                    }
                  }}
                />
              </label>
              <button
                type="button"
                className={button}
                disabled={!code.trim() || changing}
                onClick={submitCode}
              >
                {t("codexContinueLogin")}
              </button>
            </div>
          )}
        </>
      ) : (
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={start}
        >
          {busy ? (
            <LoaderCircle
              size={14}
              className="shrink-0 animate-grimoire-spin motion-reduce:animate-none"
            />
          ) : (
            <ExternalLink size={14} className="shrink-0" />
          )}
          {loading ? t("codexCheckingLogin") : t("codexSignIn")}
        </button>
      )}
      {error && (
        <p role="alert" className="m-0 text-[var(--theme-danger,_#a05f45)]">
          {error}
        </p>
      )}
    </div>
  );
}
