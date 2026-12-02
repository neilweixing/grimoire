import { useEffect, useState, type FormEvent } from "react";
import { LoaderCircle, Puzzle, Search, RefreshCw, Plus } from "lucide-react";
import type {
  IntegrationSnapshot,
  PluginCatalog,
  PluginUpdate,
} from "@grimoire/core";
import { useI18n } from "../i18n/i18n";
import { api } from "../shared/api/api";
import { PluginInstallDialog } from "./plugin-install-dialog";

const parsePluginSource = (source: string) => {
  if (!source.startsWith("npm:")) return { name: source, version: "" };
  const text = source.slice(4);
  const at = text.lastIndexOf("@");
  return at > 0
    ? { name: text.slice(0, at), version: text.slice(at + 1) }
    : { name: text, version: "" };
};

export function Plugins() {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<IntegrationSnapshot>();
  const [discover, setDiscover] = useState(false);
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [offset, setOffset] = useState(0);
  const [catalog, setCatalog] = useState<PluginCatalog>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [updates, setUpdates] = useState<PluginUpdate[]>([]);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateCheckFailed, setUpdateCheckFailed] = useState(false);
  const [updateCheck, setUpdateCheck] = useState(0);
  useEffect(() => {
    if (discover || !snapshot?.packages.length) {
      setCheckingUpdates(false);
      return;
    }
    const controller = new AbortController();
    setCheckingUpdates(true);
    setUpdateCheckFailed(false);
    setUpdates([]);
    void api<PluginUpdate[]>(
      `/plugins/updates${updateCheck ? "?refresh=1" : ""}`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (!controller.signal.aborted) setUpdates(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUpdateCheckFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCheckingUpdates(false);
      });
    return () => controller.abort();
  }, [discover, snapshot, updateCheck]);
  useEffect(() => {
    const controller = new AbortController();
    void api<IntegrationSnapshot>("/integrations", {
      signal: controller.signal,
    })
      .then(setSnapshot)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  const search = async (event?: FormEvent, nextOffset = 0) => {
    event?.preventDefault();
    setPending(true);
    setError("");
    try {
      const text = event ? query : searched;
      setCatalog(
        await api<PluginCatalog>(
          `/plugins/catalog?${new URLSearchParams({ query: text, offset: String(nextOffset) })}`,
        ),
      );
      setSearched(text);
      setOffset(nextOffset);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("requestFailed"));
    } finally {
      setPending(false);
    }
  };
  const action = async (
    type: "install" | "remove" | "enable" | "disable" | "update",
    source: string,
  ) => {
    setPending(true);
    setError("");
    try {
      setSnapshot(
        await api<IntegrationSnapshot>("/plugins", {
          method: "POST",
          body: JSON.stringify({
            action: type,
            source,
            ...(["install", "enable", "update"].includes(type)
              ? { trust: true }
              : {}),
          }),
        }),
      );
      setAdding(false);
      return true;
    } catch (e) {
      if (adding) throw e;
      setError(e instanceof Error ? e.message : t("requestFailed"));
      return false;
    } finally {
      setPending(false);
    }
  };
  const refresh = async () => {
    setPending(true);
    setError("");
    try {
      setSnapshot(
        await api<IntegrationSnapshot>("/integrations/reload", {
          method: "POST",
        }),
      );
      setUpdateCheck((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("requestFailed"));
    } finally {
      setPending(false);
    }
  };
  return (
    <section
      className={"plugins-panel flex-1 min-h-0 overflow-y-auto"}
      aria-labelledby="plugins-title"
    >
      <div
        className={
          "plugins-shell pt-[28px] pr-[28px] pb-[28px] pl-[28px] flex flex-col max-w-[1040px] mt-0 mr-auto mb-0 ml-auto min-h-[380px] [&_.settings-header]:shrink-0 [@media_(max-width:_600px)]:pt-[20px] [@media_(max-width:_600px)]:pr-[20px] [@media_(max-width:_600px)]:pb-[20px] [@media_(max-width:_600px)]:pl-[20px]"
        }
      >
        <header
          className={
            "plugin-page-header flex items-center justify-between gap-[16px] mb-[24px] [&_h2]:text-[24px] [&_h2]:leading-[32px] [&_h2]:font-semibold [&_h2]:mt-0 [&_h2]:mr-0 [&_h2]:mb-0 [&_h2]:ml-0"
          }
        >
          <h2 id="plugins-title">{t("plugins")}</h2>
          <div className={"plugin-page-actions flex items-center gap-[12px]"}>
            <button
              className={
                "plugin-refresh flex items-center gap-[6px] pt-[8px] pr-[12px] pb-[8px] pl-[12px] [border:1px_solid_var(--border)] rounded-[9px] text-ink bg-transparent min-h-[36px] text-[14px] leading-[20px] [&_>_svg]:block [&_>_svg]:shrink-0"
              }
              disabled={pending}
              onClick={() => void refresh()}
            >
              <RefreshCw
                size={14}
                className={
                  pending || checkingUpdates ? "spin animate-grimoire-spin" : ""
                }
              />
              {t("refreshPlugins")}
            </button>
            <button
              className={
                "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[11px] rounded-[6px]"
              }
              disabled={pending}
              onClick={() => setAdding(true)}
            >
              <Plus size={16} />
              {t("addPlugin")}
            </button>
          </div>
        </header>
        <div
          className={
            "plugin-toolbar flex items-center justify-between flex-wrap gap-[16px] mb-[24px]"
          }
        >
          <div
            className={
              "plugin-tabs flex gap-[3px] w-[244px] max-w-full pt-[3px] pr-[3px] pb-[3px] pl-[3px] rounded-[11px] [background:var(--theme-hover,_#e9e2da)] mb-0 shrink-0 [&_button]:flex-1 [&_button]:pt-[7px] [&_button]:pr-[16px] [&_button]:pb-[7px] [&_button]:pl-[16px] [&_button]:text-ink [&_button]:bg-transparent [&_button]:[border:1px_solid_transparent] [&_button]:rounded-[8px] [&_button]:text-[13px] [&_button[aria-selected=true]]:bg-surface [&_button[aria-selected=true]]:border-border [&_button[aria-selected=true]]:[box-shadow:0_1px_3px_var(--theme-shadow,_#372f280a)]"
            }
            role="tablist"
            aria-label={t("plugins")}
          >
            <button
              id="plugins-installed-tab"
              role="tab"
              aria-selected={!discover}
              aria-controls="plugins-tab-panel"
              onClick={() => setDiscover(false)}
            >
              {t("installedPlugins")}
            </button>
            <button
              id="plugins-discover-tab"
              role="tab"
              aria-selected={discover}
              aria-controls="plugins-tab-panel"
              onClick={() => {
                setDiscover(true);
                setAdding(false);
              }}
            >
              {t("discoverPlugins")}
            </button>
          </div>
          {discover && (
            <form
              className={
                "plugin-search flex [flex:1_1_320px] min-w-0 max-w-[420px] gap-[8px] items-center mt-0 mr-0 mb-0 ml-0 [&_input]:w-full [&_input]:min-w-0 [&_input]:pt-[7px] [&_input]:pr-0 [&_input]:pb-[7px] [&_input]:pl-0 [&_input]:[border:0] [&_input]:[outline:none] [&_input]:bg-transparent [&_input]:text-ink [&_input]:[font-family:inherit] [&_input]:text-[14px] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[20px] [&_button]:shrink-0 [&_button]:min-h-[36px] [&_button]:pt-[8px] [&_button]:pr-[12px] [&_button]:pb-[8px] [&_button]:pl-[12px] [&_button]:rounded-[8px] [&_button]:text-[14px] [&_button]:leading-[20px] [@media_(max-width:_600px)]:max-w-none [@media_(max-width:_600px)]:[flex-basis:100%]"
              }
              role="search"
              onSubmit={(e) => void search(e)}
            >
              <label
                className={
                  "plugin-search-field flex flex-1 min-w-0 min-h-[36px] items-center gap-[8px] pt-0 pr-[12px] pb-0 pl-[12px] [border:1px_solid_var(--border)] rounded-[8px] bg-surface text-muted [&_>_svg]:block [&_>_svg]:shrink-0 [&:focus-within]:border-accent [&:focus-within]:[box-shadow:inset_0_0_0_1px_var(--accent)]"
                }
              >
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label={t("searchPlugins")}
                  placeholder={t("searchPlugins")}
                  maxLength={200}
                />
              </label>
              <button
                className={
                  "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[11px] rounded-[6px]"
                }
                disabled={pending || !query.trim()}
              >
                {pending && (
                  <LoaderCircle
                    size={14}
                    className={"spin animate-grimoire-spin"}
                  />
                )}
                {t("search")}
              </button>
            </form>
          )}
        </div>
        <div
          className={"plugins-body min-h-0"}
          id="plugins-tab-panel"
          role="tabpanel"
          aria-labelledby={
            discover ? "plugins-discover-tab" : "plugins-installed-tab"
          }
        >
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
          {discover ? (
            <>
              {catalog?.packages.length === 0 && (
                <p
                  className={
                    "integration-empty text-center pt-[30px] pr-[10px] pb-[30px] pl-[10px] text-text text-[13px]"
                  }
                >
                  {t("noPluginMatches")}
                </p>
              )}
              <div
                className={
                  "plugin-catalog-grid grid [grid-template-columns:repeat(auto-fill,_minmax(min(100%,_260px),_1fr))] gap-[16px]"
                }
              >
                {catalog?.packages.map((pkg) => {
                  const installed = snapshot?.packages.some(
                    (p) =>
                      p.source === `npm:${pkg.name}` ||
                      p.source.startsWith(`npm:${pkg.name}@`),
                  );
                  return (
                    <article
                      className={
                        "plugin-catalog-card flex flex-col min-w-0 gap-[24px] pt-[16px] pr-[16px] pb-[16px] pl-[16px] [border:1px_solid_var(--border)] rounded-[12px] bg-surface"
                      }
                      key={pkg.name}
                    >
                      <div
                        className={
                          "plugin-catalog-heading flex items-start gap-[12px] [&_>_svg]:shrink-0 [&_>_svg]:mt-[1px] [&_>_svg]:text-muted [&_h3]:min-w-0 [&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-0 [&_h3]:ml-0 [&_h3]:text-ink [&_h3]:text-[14px] [&_h3]:font-medium [&_h3]:leading-[20px] [&_h3]:[overflow-wrap:anywhere] [&_a]:[color:inherit] [&_a]:no-underline [&_a:hover]:[text-decoration:underline]"
                        }
                      >
                        <Puzzle size={18} aria-hidden="true" />
                        <h3>
                          <a href={pkg.url} target="_blank" rel="noreferrer">
                            {pkg.name}
                          </a>
                        </h3>
                      </div>
                      <div
                        className={
                          "plugin-catalog-footer flex items-center justify-between gap-[12px] mt-auto"
                        }
                      >
                        <span
                          className={
                            "plugin-catalog-version min-w-0 text-muted text-[12px] leading-[18px] [overflow-wrap:anywhere]"
                          }
                        >
                          {pkg.version}
                        </span>
                        <button
                          className={
                            "text-button inline-flex items-center justify-center gap-[6px] align-middle whitespace-nowrap bg-transparent pt-[6px] pb-[6px] [&_>_svg]:block [&_>_svg]:shrink-0 plugin-install shrink-0 min-h-[32px] pr-[10px] pl-[10px] [border:1px_solid_var(--border)] rounded-[8px] text-accent text-[14px] leading-[20px]"
                          }
                          disabled={pending || installed}
                          onClick={() =>
                            void action("install", `npm:${pkg.name}`)
                          }
                        >
                          {installed
                            ? t("pluginInstalled")
                            : t("installAndTrust")}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              {catalog && (
                <div
                  className={
                    "plugin-pagination flex items-center justify-between gap-[12px] mb-[20px] text-[12px] mt-[20px] mr-0 ml-0 text-muted"
                  }
                >
                  <button
                    className={
                      "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                    }
                    disabled={pending || offset === 0}
                    onClick={() =>
                      void search(undefined, Math.max(0, offset - 24))
                    }
                  >
                    {t("previousPage")}
                  </button>
                  <span>
                    {offset + 1}–{Math.min(offset + 24, catalog.total)} /{" "}
                    {catalog.total}
                  </span>
                  <button
                    className={
                      "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                    }
                    disabled={pending || offset + 24 >= catalog.total}
                    onClick={() => void search(undefined, offset + 24)}
                  >
                    {t("nextPage")}
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              {snapshot?.packages.length === 0 && (
                <div
                  className={
                    "integration-empty text-center pt-[30px] pr-[10px] pb-[30px] pl-[10px] text-text text-[13px]"
                  }
                >
                  <Puzzle size={28} />
                  <p>{t("noInstalledPlugins")}</p>
                </div>
              )}
              {checkingUpdates && (
                <p
                  className={
                    "integration-loading flex gap-[8px] items-center text-[12px] text-text"
                  }
                  role="status"
                >
                  <LoaderCircle
                    size={14}
                    className={"spin animate-grimoire-spin"}
                  />
                  {t("checkingPluginUpdates")}
                </p>
              )}
              {updateCheckFailed && (
                <p
                  className={
                    "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                  }
                  role="status"
                >
                  {t("pluginUpdateCheckFailed")}{" "}
                  <button
                    className={
                      "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                    }
                    onClick={() => setUpdateCheck((value) => value + 1)}
                  >
                    {t("retryPluginUpdates")}
                  </button>
                </p>
              )}
              <div
                className={
                  "plugin-catalog-grid grid [grid-template-columns:repeat(auto-fill,_minmax(min(100%,_260px),_1fr))] gap-[16px]"
                }
              >
                {snapshot?.packages.map((pkg) => {
                  const { name, version } = parsePluginSource(pkg.source);
                  const update = updates.find(
                    (entry) => entry.source === pkg.source,
                  );
                  return (
                    <article
                      className={
                        "plugin-catalog-card flex flex-col min-w-0 gap-[24px] pt-[16px] pr-[16px] pb-[16px] pl-[16px] [border:1px_solid_var(--border)] rounded-[12px] bg-surface"
                      }
                      key={pkg.source}
                    >
                      <div
                        className={
                          "plugin-catalog-heading flex items-start gap-[12px] [&_>_svg]:shrink-0 [&_>_svg]:mt-[1px] [&_>_svg]:text-muted [&_h3]:min-w-0 [&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-0 [&_h3]:ml-0 [&_h3]:text-ink [&_h3]:text-[14px] [&_h3]:font-medium [&_h3]:leading-[20px] [&_h3]:[overflow-wrap:anywhere] [&_.plugin-card-status]:text-[12px] [&_.plugin-card-status]:leading-[18px] [&_.plugin-card-status]:font-normal [&_.plugin-card-status]:min-w-0 [&_.plugin-card-status]:[overflow-wrap:anywhere]"
                        }
                      >
                        <Puzzle size={18} aria-hidden="true" />
                        <div className={"flex-1 min-w-0"}>
                          <h3>{name}</h3>
                          <span className={"plugin-card-status text-muted"}>
                            {pkg.enabled ? t("enabled") : t("disabled")}
                          </span>
                        </div>
                      </div>
                      <div
                        className={
                          "plugin-catalog-footer flex items-center justify-between gap-[8px] mt-auto flex-wrap"
                        }
                      >
                        <span
                          className={
                            "plugin-catalog-version min-w-0 text-muted text-[12px] leading-[18px] [overflow-wrap:anywhere]"
                          }
                        >
                          {version}
                        </span>
                        <div
                          className={
                            "plugin-card-actions flex min-w-0 max-w-full items-center justify-end flex-wrap gap-[6px]"
                          }
                        >
                          {update && (
                            <button
                              className={
                                "text-button inline-flex items-center justify-center gap-[6px] align-middle whitespace-nowrap [&_>_svg]:block [&_>_svg]:shrink-0 plugin-update-button pt-[5px] pr-[10px] pb-[5px] pl-[10px] rounded-[8px] bg-accent-soft text-accent text-[13px] leading-[18px]"
                              }
                              disabled={pending}
                              onClick={() => void action("update", pkg.source)}
                            >
                              {t("updatePlugin")}
                            </button>
                          )}
                          <button
                            className={
                              "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                            }
                            disabled={pending}
                            onClick={() =>
                              void action(
                                pkg.enabled ? "disable" : "enable",
                                pkg.source,
                              )
                            }
                          >
                            {pkg.enabled
                              ? t("disablePlugin")
                              : t("enableAndTrust")}
                          </button>
                          <button
                            className={
                              "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0 danger"
                            }
                            disabled={pending}
                            onClick={() => void action("remove", pkg.source)}
                          >
                            {t("remove")}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}

          {pending && (
            <p
              className={
                "integration-loading flex gap-[8px] items-center text-[12px] text-text"
              }
              role="status"
            >
              <LoaderCircle
                size={14}
                className={"spin animate-grimoire-spin"}
              />
              {t("pluginPending")}
            </p>
          )}
        </div>
      </div>
      {adding && (
        <PluginInstallDialog
          onClose={() => setAdding(false)}
          onInstall={async (source) => {
            await action("install", source);
          }}
        />
      )}
    </section>
  );
}
