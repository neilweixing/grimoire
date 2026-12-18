import { isCodexProvider, modelDisplayName } from "@grimoire/core";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  KeyRound,
  Pencil,
  Plus,
  Server,
  SlidersHorizontal,
  Trash2,
  X,
  Plug,
  Layers,
} from "lucide-react";
import {
  type ProviderInput,
  type ProviderSettings,
  type PublicProvider,
  type PermissionMode,
} from "@grimoire/core";
import { Select } from "../shared/ui/select";
import { api } from "../shared/api/api";
import { ProviderForm } from "../providers/provider-form";
import { IntegrationSettings } from "../integrations/integration-settings";
import { useUserPreferences } from "./preferences";
import { AppVersion } from "../desktop/desktop-updates";

import { useI18n, type Locale } from "../i18n/i18n";

export function Settings({
  settings,
  onChange,
  onClose,
  initialSection,
}: {
  settings: ProviderSettings;
  onChange: (settings: ProviderSettings) => void;
  onClose: () => void;
  initialSection: "general" | "providers";
}) {
  const { t, locale, setLocale } = useI18n();
  const [section, setSection] = useState<
    "general" | "providers" | "mcp" | "skills"
  >(initialSection);
  const dialog = useRef<HTMLDialogElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingProvider, setEditingProvider] = useState<PublicProvider>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const preferences = useUserPreferences();
  const [quitPending, setQuitPending] = useState(false);
  const [quitError, setQuitError] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const mutate = async (path: string, method: string, body?: unknown) => {
    setPending(true);
    setError("");
    try {
      const result = await api<ProviderSettings>(path, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      onChange(result);
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : t("saveFailed"));
      return false;
    } finally {
      setPending(false);
    }
  };
  const edit = (provider?: PublicProvider) => {
    setError("");
    setEditingId(provider?.id || null);
    setShowForm(true);
    setEditingProvider(provider);
  };
  const save = async (input: ProviderInput) => {
    if (
      await mutate(
        editingId ? `/providers/${editingId}` : "/providers",
        editingId ? "PUT" : "POST",
        input,
      )
    ) {
      setShowForm(false);
      return true;
    }
    return false;
  };

  return (
    <dialog
      ref={dialog}
      className={
        "settings-dialog text-[12px] leading-[20px] [border:1px_solid_var(--border)] rounded-[16px] pt-0 pr-0 pb-0 pl-0 max-w-[950px] w-[calc(100%_-_64px)] max-h-[85dvh] [color:inherit] bg-surface [box-shadow:0_30px_100px_var(--theme-shadow,_#2b251f33)] overflow-hidden [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)] [@media_(max-width:_759px)]:w-[calc(100%_-_24px)] [@media_(max-width:_759px)]:max-h-[91dvh]"
      }
      aria-labelledby="settings-title"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={
          "settings-shell flex min-h-[440px] max-h-[85dvh] [@media_(max-width:_759px)]:max-h-[91dvh] [@media_(max-width:_759px)]:flex-col"
        }
      >
        <aside
          className={
            "settings-nav w-[202px] shrink-0 bg-sidebar pt-[33px] pr-[20px] pb-[33px] pl-[20px] [&_h2]:text-[20px] [&_h2]:leading-[28px] [&_h2]:font-semibold [&_h2]:mt-[13px] [&_h2]:mr-0 [&_h2]:mb-[31px] [&_h2]:ml-0 [&_h2]:text-ink [&_p]:text-[12px] [&_p]:text-text [&_p]:leading-[1.9] [&_p]:mt-[25px] [&_p]:mr-[5px] [&_p]:mb-[25px] [&_p]:ml-[5px] [@media_(max-width:_1000px)]:w-[165px] [@media_(max-width:_1000px)]:pt-[25px] [@media_(max-width:_1000px)]:pr-[14px] [@media_(max-width:_1000px)]:pb-[25px] [@media_(max-width:_1000px)]:pl-[14px] [@media_(max-width:_759px)]:block [@media_(max-width:_759px)]:w-full [@media_(max-width:_759px)]:pt-[14px] [@media_(max-width:_759px)]:pr-[18px] [@media_(max-width:_759px)]:pb-[14px] [@media_(max-width:_759px)]:pl-[18px] [@media_(max-width:_759px)]:[border-bottom:1px_solid_var(--border)] [@media_(max-width:_759px)]:[&_>_.eyebrow]:hidden [@media_(max-width:_759px)]:[&_>_h2]:hidden [@media_(max-width:_759px)]:[&_>_p]:hidden"
          }
        >
          <h2 id="settings-title">{t("settings")}</h2>
          <nav
            className={
              "settings-tabs flex flex-col gap-[6px] [@media_(max-width:_759px)]:flex-row"
            }
            aria-label={t("settings")}
          >
            <button
              className={`settings-nav-item flex items-center gap-[9px] w-full pt-[12px] pr-[12px] pb-[12px] pl-[12px] rounded-[7px] bg-transparent text-ink text-left text-[13px] leading-[20px] aria-[current=page]:bg-accent-soft [&_>_svg:last-child]:ml-auto [@media_(max-width:_759px)]:w-auto [@media_(max-width:_759px)]:[&_>_svg:last-child]:hidden ${section === "general" ? "settings-nav-active" : ""}`}
              aria-current={section === "general" ? "page" : undefined}
              onClick={() => setSection("general")}
            >
              <SlidersHorizontal size={17} /> {t("generalSettings")}{" "}
              <ChevronRight size={14} />
            </button>
            <button
              className={`settings-nav-item flex items-center gap-[9px] w-full pt-[12px] pr-[12px] pb-[12px] pl-[12px] rounded-[7px] bg-transparent text-ink text-left text-[13px] leading-[20px] aria-[current=page]:bg-accent-soft [&_>_svg:last-child]:ml-auto [@media_(max-width:_759px)]:w-auto [@media_(max-width:_759px)]:[&_>_svg:last-child]:hidden ${section === "providers" ? "settings-nav-active" : ""}`}
              aria-current={section === "providers" ? "page" : undefined}
              onClick={() => setSection("providers")}
            >
              <Server size={17} /> {t("providers")} <ChevronRight size={14} />
            </button>
            {(["mcp", "skills"] as const).map((key) => (
              <button
                key={key}
                className={`settings-nav-item flex items-center gap-[9px] w-full pt-[12px] pr-[12px] pb-[12px] pl-[12px] rounded-[7px] bg-transparent text-ink text-left text-[13px] leading-[20px] aria-[current=page]:bg-accent-soft [&_>_svg:last-child]:ml-auto [@media_(max-width:_759px)]:w-auto [@media_(max-width:_759px)]:[&_>_svg:last-child]:hidden ${section === key ? "settings-nav-active" : ""}`}
                aria-current={section === key ? "page" : undefined}
                onClick={() => setSection(key)}
              >
                {key === "mcp" ? <Plug size={17} /> : <Layers size={17} />}{" "}
                {t(key === "mcp" ? "mcpSettings" : "skillsSettings")}{" "}
                <ChevronRight size={14} />
              </button>
            ))}
          </nav>
        </aside>
        <section
          className={
            "settings-content pt-[30px] pr-[30px] pb-[30px] pl-[30px] flex-1 min-w-0 overflow-y-auto [@media_(max-width:_1000px)]:pt-[25px] [@media_(max-width:_1000px)]:pr-[25px] [@media_(max-width:_1000px)]:pb-[25px] [@media_(max-width:_1000px)]:pl-[25px] [@media_(max-width:_759px)]:pt-[23px] [@media_(max-width:_759px)]:pr-[18px] [@media_(max-width:_759px)]:pb-[23px] [@media_(max-width:_759px)]:pl-[18px]"
          }
        >
          <header
            className={
              "settings-header flex items-start justify-between gap-[10px] mb-[27px] [&_h3]:text-[20px] [&_h3]:leading-[28px] [&_h3]:font-semibold [&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-[9px] [&_h3]:ml-0 [&_h3]:text-ink [&_p]:text-[12px] [&_p]:text-text [&_p]:leading-[1.8] [&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0"
            }
          >
            <div>
              <h3>
                {t(
                  section === "general"
                    ? "generalSettings"
                    : section === "mcp"
                      ? "mcpSettings"
                      : section === "skills"
                        ? "skillsSettings"
                        : "providersTitle",
                )}
              </h3>
            </div>
            <button
              className={
                "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
              }
              aria-label={t("closeSettings")}
              onClick={onClose}
            >
              <X size={20} />
            </button>
          </header>
          {section === "mcp" || section === "skills" ? (
            <IntegrationSettings key={section} section={section} />
          ) : section === "general" ? (
            <div
              className={
                "general-settings [border-top:1px_solid_var(--border)] pt-[24px]"
              }
            >
              <h4
                className={
                  "settings-category text-[16px] leading-[24px] font-semibold text-ink mt-[24px] mr-0 mb-[12px] ml-0 [&:first-child]:mt-0"
                }
              >
                {t("permissions")}
              </h4>
              <div className="preference-row flex flex-wrap items-center gap-[14px] [&_+_.preference-row]:mt-[16px] [&_>_.select-control]:w-[172px] [&_>_.select-control]:shrink-0">
                <div className="preference-description min-w-0 flex-1">
                  <label
                    htmlFor="default-permission-mode"
                    className="text-[13px] leading-[20px] font-medium text-ink"
                  >
                    {t("defaultPermissions")}
                  </label>
                </div>
                <Select
                  id="default-permission-mode"
                  label={t("defaultPermissions")}
                  value={preferences.preferences.defaultPermissionMode}
                  disabled={!preferences.ready || preferences.pending}
                  options={[
                    { value: "read-only", label: t("permissionReadOnly") },
                    { value: "workspace", label: t("permissionWorkspace") },
                    { value: "full", label: t("permissionFull") },
                  ]}
                  onChange={(value) =>
                    void preferences.update({
                      defaultPermissionMode: value as PermissionMode,
                    })
                  }
                />
              </div>
              <h4
                className={
                  "settings-category text-[16px] leading-[24px] font-semibold text-ink mt-[24px] mr-0 mb-[12px] ml-0 [&:first-child]:mt-0"
                }
              >
                {t("commonCategory")}
              </h4>
              <div
                className={
                  "preference-row flex items-center gap-[14px] [&_>_.small-button]:min-h-[36px] [&_>_.small-button]:pt-[8px] [&_>_.small-button]:pr-[12px] [&_>_.small-button]:pb-[8px] [&_>_.small-button]:pl-[12px] [&_>_.small-button]:rounded-[8px] [&_>_.small-button]:border-border [&_>_.small-button]:bg-surface [&_>_.small-button]:text-ink [&_>_.small-button]:text-[12px] [&_>_.small-button:hover:not(:disabled)]:border-accent-border [&_>_.small-button:hover:not(:disabled)]:bg-accent-soft [&_>_.small-button:hover:not(:disabled)]:text-ink [&_>_.small-button:disabled]:border-border [&_>_.small-button:disabled]:bg-surface [&_>_.small-button:disabled]:opacity-[0.5] [&_+_.preference-row]:mt-[16px] [&_select]:bg-surface [&_select]:text-ink [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[7px] [&_select]:pt-[10px] [&_select]:pr-[12px] [&_select]:pb-[10px] [&_select]:pl-[12px] [&_select]:text-[12px] [@media_(max-width:_759px)]:flex-wrap [@media_(max-width:_759px)]:[&_select]:ml-[54px] [&_>_.select-control]:[flex:0_0_172px] [&_>_.select-control]:w-[172px] [@media_(max-width:_520px)]:[&_>_.select-control]:[flex-basis:140px] [@media_(max-width:_520px)]:[&_>_.select-control]:w-[140px]"
                }
              >
                <div
                  className={
                    "preference-description flex-1 [&_label]:text-ink [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:font-medium [&_p]:mt-[7px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:text-text [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:max-w-[310px]"
                  }
                >
                  <label htmlFor="interface-language">{t("language")}</label>
                </div>
                <Select
                  id="interface-language"
                  label={t("language")}
                  value={locale}
                  disabled={!preferences.ready || preferences.pending}
                  options={[
                    { value: "zh", label: "简体中文" },
                    { value: "en", label: "English" },
                  ]}
                  onChange={(value) => setLocale(value as Locale)}
                />
              </div>
              <div
                className={
                  "preference-row flex items-center gap-[14px] [&_>_.small-button]:min-h-[36px] [&_>_.small-button]:pt-[8px] [&_>_.small-button]:pr-[12px] [&_>_.small-button]:pb-[8px] [&_>_.small-button]:pl-[12px] [&_>_.small-button]:rounded-[8px] [&_>_.small-button]:border-border [&_>_.small-button]:bg-surface [&_>_.small-button]:text-ink [&_>_.small-button]:text-[12px] [&_>_.small-button:hover:not(:disabled)]:border-accent-border [&_>_.small-button:hover:not(:disabled)]:bg-accent-soft [&_>_.small-button:hover:not(:disabled)]:text-ink [&_>_.small-button:disabled]:border-border [&_>_.small-button:disabled]:bg-surface [&_>_.small-button:disabled]:opacity-[0.5] [&_+_.preference-row]:mt-[16px] [&_select]:bg-surface [&_select]:text-ink [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[7px] [&_select]:pt-[10px] [&_select]:pr-[12px] [&_select]:pb-[10px] [&_select]:pl-[12px] [&_select]:text-[12px] [@media_(max-width:_759px)]:flex-wrap [@media_(max-width:_759px)]:[&_select]:ml-[54px] [&_>_.select-control]:[flex:0_0_172px] [&_>_.select-control]:w-[172px] [@media_(max-width:_520px)]:[&_>_.select-control]:[flex-basis:140px] [@media_(max-width:_520px)]:[&_>_.select-control]:w-[140px]"
                }
              >
                <div
                  className={
                    "preference-description flex-1 [&_label]:text-ink [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:font-medium [&_p]:mt-[7px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:text-text [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:max-w-[310px]"
                  }
                >
                  <label htmlFor="interface-appearance">
                    {t("appearance")}
                  </label>
                </div>
                <Select
                  id="interface-appearance"
                  label={t("appearance")}
                  value={preferences.preferences.appearance}
                  disabled={!preferences.ready || preferences.pending}
                  options={[
                    { value: "light", label: t("appearanceLight") },
                    { value: "dark", label: t("appearanceDark") },
                  ]}
                  onChange={(value) =>
                    void preferences.update({
                      appearance: value as "light" | "dark",
                    })
                  }
                />
              </div>
              {window.grimoireDesktop?.app?.clearCache && <CacheSettings />}
              <h4
                className={
                  "settings-category text-[16px] leading-[24px] font-semibold text-ink mt-[24px] mr-0 mb-[12px] ml-0 [&:first-child]:mt-0"
                }
              >
                {t("securityCategory")}
              </h4>

              <div
                className={
                  "preference-row flex items-center gap-[14px] [&_>_.small-button]:min-h-[36px] [&_>_.small-button]:pt-[8px] [&_>_.small-button]:pr-[12px] [&_>_.small-button]:pb-[8px] [&_>_.small-button]:pl-[12px] [&_>_.small-button]:rounded-[8px] [&_>_.small-button]:border-border [&_>_.small-button]:bg-surface [&_>_.small-button]:text-ink [&_>_.small-button]:text-[12px] [&_>_.small-button:hover:not(:disabled)]:border-accent-border [&_>_.small-button:hover:not(:disabled)]:bg-accent-soft [&_>_.small-button:hover:not(:disabled)]:text-ink [&_>_.small-button:disabled]:border-border [&_>_.small-button:disabled]:bg-surface [&_>_.small-button:disabled]:opacity-[0.5] [&_+_.preference-row]:mt-[16px] [&_select]:bg-surface [&_select]:text-ink [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[7px] [&_select]:pt-[10px] [&_select]:pr-[12px] [&_select]:pb-[10px] [&_select]:pl-[12px] [&_select]:text-[12px] [@media_(max-width:_759px)]:flex-wrap [@media_(max-width:_759px)]:[&_select]:ml-[54px] [&_>_.select-control]:[flex:0_0_172px] [&_>_.select-control]:w-[172px] [@media_(max-width:_520px)]:[&_>_.select-control]:[flex-basis:140px] [@media_(max-width:_520px)]:[&_>_.select-control]:w-[140px]"
                }
              >
                <div
                  className={
                    "preference-description flex-1 [&_label]:text-ink [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:font-medium [&_p]:mt-[7px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:text-text [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:max-w-[310px]"
                  }
                >
                  <label id="ignore-browser-certificates">
                    {t("ignoreBrowserCertificates")}
                  </label>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="ignore-browser-certificates"
                  aria-checked={preferences.preferences.ignoreCertificateErrors}
                  disabled={
                    !window.grimoireDesktop?.browser ||
                    !preferences.ready ||
                    preferences.pending
                  }
                  className={`preference-switch shrink-0 w-[38px] h-[23px] pt-[3px] pr-[3px] pb-[3px] pl-[3px] rounded-[20px] [background:var(--theme-disabled,_#d8cdc2)] [transition:background_0.15s] [&_>_span]:block [&_>_span]:w-[17px] [&_>_span]:h-[17px] [&_>_span]:rounded-[50%] [&_>_span]:[background:var(--switch-thumb,_var(--surface))] [&_>_span]:[box-shadow:0_1px_3px_var(--theme-shadow,_#40383020)] [&_>_span]:[transition:transform_0.15s] [&.is-on]:bg-accent [&[aria-checked=true]]:bg-accent [&.is-on_>_span]:[transform:translateX(15px)] [&.is-on_>_span]:[background:var(--switch-thumb-on,_var(--surface))] [&[aria-checked=true]_>_span]:[transform:translateX(15px)] [&[aria-checked=true]_>_span]:[background:var(--switch-thumb-on,_var(--surface))] ${preferences.preferences.ignoreCertificateErrors ? "is-on" : ""}`}
                  onClick={() =>
                    void preferences.update({
                      ignoreCertificateErrors:
                        !preferences.preferences.ignoreCertificateErrors,
                    })
                  }
                >
                  <span />
                </button>
              </div>
              {preferences.failed && (
                <p
                  className={
                    "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                  }
                  role="alert"
                >
                  {t("preferencesFailed")}
                  <button
                    className={
                      "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                    }
                    disabled={preferences.pending}
                    onClick={() => void preferences.reload()}
                  >
                    {t("retryPreferences")}
                  </button>
                </p>
              )}
              <footer
                className={
                  "general-settings-footer flex items-center justify-between flex-wrap gap-[12px] mt-[28px] pt-[18px] [border-top:1px_solid_var(--border)] [&_.quit-application]:text-[12px] [&_.quit-application]:leading-[20px]"
                }
              >
                <AppVersion />
                {window.grimoireDesktop?.app && (
                  <button
                    type="button"
                    className={
                      "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0 quit-application"
                    }
                    disabled={quitPending}
                    onClick={async () => {
                      setQuitPending(true);
                      setQuitError(false);
                      try {
                        await window.grimoireDesktop!.app!.quit();
                      } catch {
                        setQuitPending(false);
                        setQuitError(true);
                      }
                    }}
                  >
                    {t("quitApplication")}
                  </button>
                )}
              </footer>
              {quitError && (
                <p
                  className={
                    "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                  }
                  role="alert"
                >
                  {t("quitApplicationFailed")}
                </p>
              )}
            </div>
          ) : (
            <>
              {error && (
                <div
                  className={
                    "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                  }
                  role="alert"
                >
                  {error}
                </div>
              )}
              <div className={"provider-list flex flex-col gap-[10px]"}>
                {settings.providers.map((provider) => (
                  <div
                    key={provider.id}
                    className={`provider-card flex items-center gap-[12px] [border:1px_solid_var(--border)] rounded-[9px] pt-[15px] pr-[13px] pb-[15px] pl-[13px] [&.active]:border-accent-border [&.active]:[background:var(--theme-hover,_#fcf5ee)] [@media_(max-width:_759px)]:gap-[8px] [@media_(max-width:_759px)]:pt-[13px] [@media_(max-width:_759px)]:pr-[9px] [@media_(max-width:_759px)]:pb-[13px] [@media_(max-width:_759px)]:pl-[9px] [@media_(max-width:_759px)]:flex-wrap ${settings.activeProviderId === provider.id ? "active" : ""}`}
                  >
                    <div
                      className={`provider-icon grid [place-items:center] shrink-0 w-[39px] h-[39px] [background:var(--theme-panel,_#f3eee9)] rounded-[9px] [color:var(--theme-muted,_#837161)] text-[18px] [font-weight:550] [&.anthropic]:[background:var(--theme-panel,_#f3e9e1)] [&.anthropic]:[color:var(--theme-warning,_#ab8062)] [&.openai-compatible]:[background:var(--theme-panel,_#e9edf2)] [&.openai-compatible]:[color:var(--theme-link,_#748b9f)] [@media_(max-width:_759px)]:w-[32px] [@media_(max-width:_759px)]:h-[32px] ${provider.kind}`}
                    >
                      {provider.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div
                      className={
                        "provider-info flex-1 min-w-0 [&_strong]:text-ink [&_strong]:font-medium [&_strong]:text-[13px] [&_strong]:leading-[20px] [&_strong]:block [&_strong]:[overflow-wrap:anywhere] [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:text-text [&_p]:mt-[6px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:[overflow-wrap:anywhere] [@media_(max-width:_759px)]:min-w-[120px]"
                      }
                    >
                      <strong>{provider.name}</strong>
                      <p>
                        {modelDisplayName(
                          provider,
                          settings.activeProviderId === provider.id
                            ? settings.activeModel || provider.model
                            : provider.model,
                        )}
                      </p>
                      <span
                        className={
                          "key-status flex items-center gap-[4px] text-[12px] leading-[18px] [color:var(--theme-muted,_#afa092)] mt-[6px]"
                        }
                      >
                        <KeyRound size={11} />
                        {isCodexProvider(provider)
                          ? t("codexSubscription")
                          : provider.hasApiKey
                            ? t("keyConfigured")
                            : t("keyMissing")}
                      </span>
                    </div>
                    <div
                      className={
                        "provider-actions flex items-center gap-[3px] [@media_(max-width:_759px)]:ml-auto"
                      }
                    >
                      <button
                        className={
                          "small-button flex items-center justify-center gap-[4px] [background:var(--theme-panel,_#f4eee9)] [border:1px_solid_var(--theme-border,_#eae0d6)] rounded-[5px] pt-[6px] pr-[9px] pb-[6px] pl-[9px] whitespace-nowrap text-[12px] text-ink [&:disabled]:opacity-[1] [&:disabled]:[color:var(--theme-muted,_#998776)] [&:disabled]:bg-transparent [&:disabled]:[border-color:transparent] [&_>_svg]:block [&_>_svg]:shrink-0"
                        }
                        disabled={
                          pending || settings.activeProviderId === provider.id
                        }
                        onClick={() =>
                          void mutate("/providers/active", "PUT", {
                            id: provider.id,
                          })
                        }
                      >
                        {settings.activeProviderId === provider.id ? (
                          <>
                            <Check size={14} /> {t("active")}
                          </>
                        ) : (
                          t("activate")
                        )}
                      </button>
                      <button
                        className={
                          "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                        }
                        disabled={pending}
                        aria-label={`${t("edit")} ${provider.name}`}
                        onClick={() => edit(provider)}
                      >
                        <Pencil size={15} />
                      </button>
                      {deleting === provider.id ? (
                        <button
                          className={
                            "danger-button [background:var(--theme-danger-soft,_#f9eee7)] [color:var(--theme-danger,_#b28368)] rounded-[4px] text-[12px] pt-[7px] pr-[7px] pb-[7px] pl-[7px]"
                          }
                          disabled={pending}
                          onClick={async () => {
                            if (
                              await mutate(
                                `/providers/${provider.id}`,
                                "DELETE",
                              )
                            ) {
                              setDeleting(null);
                              if (editingId === provider.id) setShowForm(false);
                            }
                          }}
                        >
                          {t("confirmRemove")}
                        </button>
                      ) : (
                        <button
                          className={
                            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                          }
                          disabled={pending}
                          aria-label={`${t("remove")} ${provider.name}`}
                          onClick={() => setDeleting(provider.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {!showForm ? (
                <button
                  className={
                    "add-provider w-full flex items-center justify-center gap-[7px] bg-surface [border:1px_dashed_var(--theme-border,_#d7ccc1)] pt-[14px] pr-[14px] pb-[14px] pl-[14px] text-ink rounded-[8px] text-[12px] mt-[16px]"
                  }
                  onClick={() => edit()}
                >
                  <Plus size={17} /> {t("addProvider")}
                </button>
              ) : (
                <ProviderForm
                  key={editingId ?? "new"}
                  provider={editingProvider}
                  pending={pending}
                  onSave={save}
                  onCancel={() => setShowForm(false)}
                />
              )}
            </>
          )}
        </section>
      </div>
    </dialog>
  );
}

function CacheSettings() {
  const { t } = useI18n();
  const preferences = useUserPreferences();
  const days = preferences.preferences.cacheCleanupDays;
  const [draft, setDraft] = useState(String(days || 7));
  const [invalidDays, setInvalidDays] = useState(false);
  const lastEnabled = useRef(days || 7);
  const saving = useRef(false);
  useEffect(() => {
    if (days > 0) lastEnabled.current = days;
    if (!preferences.pending) setDraft(String(days || lastEnabled.current));
  }, [days, preferences.pending, preferences.failed]);
  const saveDays = async (value: number) => {
    if (saving.current) return;
    saving.current = true;
    try {
      await preferences.update({ cacheCleanupDays: value });
    } finally {
      saving.current = false;
    }
  };
  const [state, setState] = useState<"idle" | "pending" | "success" | "error">(
    "idle",
  );
  const pending = useRef(false);
  useEffect(() => {
    if (state !== "success") return;
    const timer = setTimeout(() => setState("idle"), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <>
      <h4
        className={
          "settings-category text-[16px] leading-[24px] font-semibold text-ink mt-[24px] mr-0 mb-[12px] ml-0 [&:first-child]:mt-0"
        }
      >
        {t("storageCategory")}
      </h4>
      <div
        className={
          "preference-row flex items-center gap-[14px] [&_>_.small-button]:min-h-[36px] [&_>_.small-button]:pt-[8px] [&_>_.small-button]:pr-[12px] [&_>_.small-button]:pb-[8px] [&_>_.small-button]:pl-[12px] [&_>_.small-button]:rounded-[8px] [&_>_.small-button]:border-border [&_>_.small-button]:bg-surface [&_>_.small-button]:text-ink [&_>_.small-button]:text-[12px] [&_>_.small-button:hover:not(:disabled)]:border-accent-border [&_>_.small-button:hover:not(:disabled)]:bg-accent-soft [&_>_.small-button:hover:not(:disabled)]:text-ink [&_>_.small-button:disabled]:border-border [&_>_.small-button:disabled]:bg-surface [&_>_.small-button:disabled]:opacity-[0.5] [&_+_.preference-row]:mt-[16px] [&_select]:bg-surface [&_select]:text-ink [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[7px] [&_select]:pt-[10px] [&_select]:pr-[12px] [&_select]:pb-[10px] [&_select]:pl-[12px] [&_select]:text-[12px] [@media_(max-width:_759px)]:flex-wrap [@media_(max-width:_759px)]:[&_select]:ml-[54px] [&_>_.select-control]:[flex:0_0_172px] [&_>_.select-control]:w-[172px] [@media_(max-width:_520px)]:[&_>_.select-control]:[flex-basis:140px] [@media_(max-width:_520px)]:[&_>_.select-control]:w-[140px]"
        }
      >
        <div
          className={
            "preference-description flex-1 [&_label]:text-ink [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:font-medium [&_p]:mt-[7px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:text-text [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:max-w-[310px]"
          }
        >
          <label id="cache-cleanup-label">{t("cacheCleanupSchedule")}</label>
        </div>
        <div
          className={
            "cache-schedule-control flex items-center justify-end gap-[12px] w-[172px]"
          }
        >
          <div
            className={`cache-days-field flex items-center min-h-[36px] pt-0 pr-[10px] pb-0 pl-[10px] gap-[6px] [border:1px_solid_var(--border)] rounded-[8px] bg-surface text-muted text-[12px] leading-[20px] [&:focus-within]:border-accent [&.is-disabled]:opacity-[0.5] [&_input]:w-[52px] [&_input]:[border:0] [&_input]:pt-[6px] [&_input]:pr-0 [&_input]:pb-[6px] [&_input]:pl-0 [&_input]:[outline:none] [&_input]:bg-transparent [&_input]:text-ink [&_input]:[font-family:inherit] [&_input]:[font-size:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] ${!days ? "is-disabled" : ""}`}
          >
            <input
              type="number"
              min={1}
              max={365}
              step={1}
              value={draft}
              aria-label={t("cacheCleanupDays")}
              aria-invalid={invalidDays}
              aria-describedby={invalidDays ? "cache-cleanup-error" : undefined}
              disabled={!days || !preferences.ready || preferences.pending}
              onChange={(event) => {
                setDraft(event.target.value);
                setInvalidDays(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              onBlur={() => {
                const value = Number(draft);
                if (
                  !draft.trim() ||
                  !Number.isInteger(value) ||
                  value < 1 ||
                  value > 365
                ) {
                  setInvalidDays(true);
                  return;
                }
                if (value !== days) void saveDays(value);
              }}
            />
            <span>{t("daysUnit")}</span>
          </div>
          <button
            type="button"
            className={`preference-switch shrink-0 w-[38px] h-[23px] pt-[3px] pr-[3px] pb-[3px] pl-[3px] rounded-[20px] [background:var(--theme-disabled,_#d8cdc2)] [transition:background_0.15s] [&_>_span]:block [&_>_span]:w-[17px] [&_>_span]:h-[17px] [&_>_span]:rounded-[50%] [&_>_span]:[background:var(--switch-thumb,_var(--surface))] [&_>_span]:[box-shadow:0_1px_3px_var(--theme-shadow,_#40383020)] [&_>_span]:[transition:transform_0.15s] [&.is-on]:bg-accent [&[aria-checked=true]]:bg-accent [&.is-on_>_span]:[transform:translateX(15px)] [&.is-on_>_span]:[background:var(--switch-thumb-on,_var(--surface))] [&[aria-checked=true]_>_span]:[transform:translateX(15px)] [&[aria-checked=true]_>_span]:[background:var(--switch-thumb-on,_var(--surface))] ${days ? "is-on" : ""}`}
            role="switch"
            aria-labelledby="cache-cleanup-label"
            aria-checked={days > 0}
            title={!days ? t("cacheCleanupOff") : undefined}
            disabled={!preferences.ready || preferences.pending}
            onClick={() => {
              setInvalidDays(false);
              void saveDays(days ? 0 : lastEnabled.current);
            }}
          >
            <span />
          </button>
        </div>
      </div>

      <div
        className={
          "preference-row flex items-center gap-[14px] [&_>_.small-button]:min-h-[36px] [&_>_.small-button]:pt-[8px] [&_>_.small-button]:pr-[12px] [&_>_.small-button]:pb-[8px] [&_>_.small-button]:pl-[12px] [&_>_.small-button]:rounded-[8px] [&_>_.small-button]:border-border [&_>_.small-button]:bg-surface [&_>_.small-button]:text-ink [&_>_.small-button]:text-[12px] [&_>_.small-button:hover:not(:disabled)]:border-accent-border [&_>_.small-button:hover:not(:disabled)]:bg-accent-soft [&_>_.small-button:hover:not(:disabled)]:text-ink [&_>_.small-button:disabled]:border-border [&_>_.small-button:disabled]:bg-surface [&_>_.small-button:disabled]:opacity-[0.5] [&_+_.preference-row]:mt-[16px] [&_select]:bg-surface [&_select]:text-ink [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[7px] [&_select]:pt-[10px] [&_select]:pr-[12px] [&_select]:pb-[10px] [&_select]:pl-[12px] [&_select]:text-[12px] [@media_(max-width:_759px)]:flex-wrap [@media_(max-width:_759px)]:[&_select]:ml-[54px] [&_>_.select-control]:[flex:0_0_172px] [&_>_.select-control]:w-[172px] [@media_(max-width:_520px)]:[&_>_.select-control]:[flex-basis:140px] [@media_(max-width:_520px)]:[&_>_.select-control]:w-[140px]"
        }
      >
        <div
          className={
            "preference-description flex-1 [&_label]:text-ink [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:font-medium [&_p]:mt-[7px] [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:text-text [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:max-w-[310px]"
          }
        >
          <label id="browser-cache-label">{t("browserCache")}</label>
        </div>
        <button
          type="button"
          className={
            "small-button flex items-center justify-center gap-[4px] [background:var(--theme-panel,_#f4eee9)] [border:1px_solid_var(--theme-border,_#eae0d6)] rounded-[5px] pt-[6px] pr-[9px] pb-[6px] pl-[9px] whitespace-nowrap text-[12px] text-ink [&:disabled]:opacity-[1] [&:disabled]:[color:var(--theme-muted,_#998776)] [&:disabled]:bg-transparent [&:disabled]:[border-color:transparent] [&_>_svg]:block [&_>_svg]:shrink-0"
          }
          aria-describedby="browser-cache-label"
          disabled={state === "pending"}
          aria-busy={state === "pending"}
          onClick={async () => {
            if (pending.current) return;
            pending.current = true;
            setState("pending");
            try {
              await window.grimoireDesktop!.app!.clearCache!();
              setState("success");
            } catch {
              setState("error");
            } finally {
              pending.current = false;
            }
          }}
        >
          {t(state === "pending" ? "clearingCache" : "clearCache")}
        </button>
      </div>
      {invalidDays && (
        <p
          className={
            "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
          }
          id="cache-cleanup-error"
          role="alert"
        >
          {t("cacheCleanupDaysInvalid")}
        </p>
      )}
      {state === "success" && (
        <p
          className={
            "settings-cache-status mt-[8px] mr-0 mb-0 ml-0 text-muted text-[12px] leading-[18px]"
          }
          role="status"
        >
          {t("cacheCleared")}
        </p>
      )}
      {state === "error" && (
        <p
          className={
            "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
          }
          role="alert"
        >
          {t("clearCacheFailed")}
        </p>
      )}
    </>
  );
}
