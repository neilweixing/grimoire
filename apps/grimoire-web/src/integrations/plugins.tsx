import { useEffect, useRef, useState } from "react";
import { Brain, Globe, LoaderCircle } from "lucide-react";
import type { BuiltinPluginId, IntegrationSnapshot } from "@grimoire/core";
import { useI18n } from "../i18n/i18n";
import { api } from "../shared/api/api";

export function Plugins() {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<IntegrationSnapshot>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [installing, setInstalling] = useState<BuiltinPluginId>();
  const busy = useRef(false);
  const mounted = useRef(true);
  const switchFocus = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (pending || !switchFocus.current) return;
    const trigger = switchFocus.current;
    switchFocus.current = null;
    if (document.activeElement === document.body) {
      const next = trigger.isConnected
        ? trigger
        : document.getElementById(`plugin-toggle-${trigger.dataset.plugin}`);
      next?.focus({ preventScroll: true });
    }
  }, [pending]);
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void api<IntegrationSnapshot>("/integrations", {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setSnapshot(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, []);
  const change = async (id: BuiltinPluginId, enabled?: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setInstalling(enabled === undefined ? id : undefined);
    try {
      const next = await api<IntegrationSnapshot>(
        enabled === undefined ? "/plugins/install" : "/plugins",
        {
          method: enabled === undefined ? "POST" : "PUT",
          body: JSON.stringify(
            enabled === undefined ? { id } : { id, enabled },
          ),
        },
      );
      if (mounted.current) setSnapshot(next);
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : t("requestFailed"));
    } finally {
      busy.current = false;
      if (mounted.current) {
        setPending(false);
        setInstalling(undefined);
      }
    }
  };
  const reload = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const next = await api<IntegrationSnapshot>("/integrations");
      if (mounted.current) {
        setSnapshot(next);
        setError("");
      }
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : t("requestFailed"));
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  };
  return (
    <section
      className="plugins-panel flex-1 min-h-0 overflow-y-auto"
      aria-labelledby="plugins-title"
      aria-busy={pending}
    >
      <div className="mx-auto flex max-w-[800px] flex-col gap-[24px] p-[28px] max-[600px]:p-[20px]">
        <header>
          <h2
            id="plugins-title"
            className="m-0 text-[20px] leading-[28px] font-semibold text-ink"
          >
            {t("plugins")}
          </h2>
          <p className="mt-[8px] mb-0 text-[12px] leading-[18px] text-text">
            {t("builtinPluginsHint")}
          </p>
        </header>
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-[12px] rounded-[8px] border border-[var(--theme-danger-border)] bg-[var(--theme-danger-soft)] p-[12px] text-[12px] leading-[18px] text-[var(--theme-danger)]"
          >
            <span>{error}</span>
            <button
              type="button"
              disabled={pending}
              onClick={() => void reload()}
              className="shrink-0 rounded-[8px] border border-border bg-transparent px-[12px] py-[8px] text-[12px] leading-[20px] text-ink"
            >
              {t("retryConnection")}
            </button>
          </div>
        )}
        {!snapshot && !error && (
          <LoaderCircle
            size={16}
            aria-label={t("pluginsLoading")}
            className="animate-grimoire-spin text-muted"
          />
        )}
        <div className="flex flex-col gap-[16px]">
          {snapshot?.plugins.map((plugin) => {
            const memory = plugin.id === "memory";
            const Icon = memory ? Brain : Globe;
            const name = t(memory ? "memoryPlugin" : "webAccessPlugin");
            return (
              <article
                key={plugin.id}
                className="flex min-w-0 items-center gap-[12px] rounded-[12px] border border-border bg-surface p-[16px]"
              >
                <Icon
                  size={20}
                  className="shrink-0 text-muted"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-[10px] gap-y-[4px]">
                    <h3 className="m-0 text-[13px] leading-[20px] font-medium text-ink">
                      {name}
                    </h3>
                    <span className="text-[12px] leading-[18px] text-muted">
                      {plugin.installedVersion
                        ? `${plugin.installedVersion}${plugin.status !== "ready" ? ` → ${plugin.version}` : ""}`
                        : `${t(plugin.status === "broken" ? "pluginBroken" : "pluginNotInstalled")} · ${plugin.version}`}
                    </span>
                  </div>
                  <p className="mt-[4px] mb-0 text-[12px] leading-[18px] text-text">
                    {t(
                      memory
                        ? "memoryPluginDescription"
                        : "webAccessPluginDescription",
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-[12px] max-w-[180px]">
                  {plugin.status !== "ready" && (
                    <button
                      type="button"
                      data-plugin={plugin.id}
                      disabled={pending}
                      aria-label={`${t(plugin.status === "not-installed" ? "installPlugin" : plugin.status === "update-required" ? "updatePlugin" : "restorePlugin")}: ${name}`}
                      className="inline-flex min-h-[36px] items-center justify-center gap-[6px] rounded-[8px] border border-border bg-transparent px-[12px] py-[8px] text-[12px] leading-[20px] text-ink hover:bg-accent-soft"
                      onClick={(event) => {
                        if (document.activeElement === event.currentTarget)
                          switchFocus.current = event.currentTarget;
                        void change(plugin.id);
                      }}
                    >
                      {installing === plugin.id && (
                        <LoaderCircle
                          size={14}
                          className="animate-grimoire-spin motion-reduce:animate-none"
                        />
                      )}
                      {t(
                        plugin.status === "not-installed"
                          ? "installPlugin"
                          : plugin.status === "update-required"
                            ? "updatePlugin"
                            : "restorePlugin",
                      )}
                    </button>
                  )}
                  {plugin.status === "ready" && (
                    <button
                      type="button"
                      id={`plugin-toggle-${plugin.id}`}
                      data-plugin={plugin.id}
                      role="switch"
                      aria-label={name}
                      aria-checked={plugin.enabled}
                      disabled={pending}
                      className="preference-switch h-[23px] w-[38px] shrink-0 rounded-[20px] bg-[var(--theme-disabled,_#d8cdc2)] p-[3px] transition-colors aria-checked:bg-accent [&>span]:block [&>span]:h-[17px] [&>span]:w-[17px] [&>span]:rounded-full [&>span]:bg-[var(--switch-thumb,_var(--surface))] [&>span]:shadow-sm [&>span]:transition-transform [&[aria-checked=true]>span]:translate-x-[15px] [&[aria-checked=true]>span]:bg-[var(--switch-thumb-on,_var(--surface))] motion-reduce:transition-none motion-reduce:[&>span]:transition-none"
                      onClick={(event) => {
                        if (document.activeElement === event.currentTarget)
                          switchFocus.current = event.currentTarget;
                        void change(plugin.id, !plugin.enabled);
                      }}
                    >
                      <span />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        {Boolean(snapshot?.pendingReloads) && (
          <p role="status" className="m-0 text-[12px] leading-[18px] text-text">
            {t("integrationPending")}
          </p>
        )}
        {snapshot?.diagnostics
          .filter((issue) => issue.source === "plugins")
          .map((issue, index) => (
            <div
              key={index}
              role="alert"
              className="rounded-[8px] border border-[var(--theme-danger-border)] bg-[var(--theme-danger-soft)] p-[12px] text-[12px] leading-[18px] text-[var(--theme-danger)]"
            >
              <span className="[overflow-wrap:anywhere]">{issue.message}</span>
              {issue.path ? (
                <span className="mt-[2px] block [overflow-wrap:anywhere] opacity-75">
                  {issue.path}
                </span>
              ) : null}
            </div>
          ))}
      </div>
    </section>
  );
}
