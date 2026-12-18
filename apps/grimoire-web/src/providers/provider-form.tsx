import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  LoaderCircle,
  RefreshCw,
  FlaskConical,
  Plug,
  Trash2,
  X,
} from "lucide-react";
import {
  thinkingLevelSchema,
  isCodexProvider,
  configuredModelIds,
  modelDisplayName,
  type ModelCapabilities,
  type ModelConnectionTestResult,
  type ModelProbeResult,
  type ProviderCatalog,
  type ProviderInput,
  type ProviderModel,
  type ProviderModelList,
  type PublicProvider,
  type ThinkingLevel,
} from "@grimoire/core";
import { CodexLogin } from "./codex-login";
import { ConfirmDialog } from "../shared/ui/confirm-dialog";
import { Select } from "../shared/ui/select";
import { api } from "../shared/api/api";
import { useI18n } from "../i18n/i18n";
import { levelLabels } from "./model-picker";

export function formatLatency(milliseconds: number) {
  return milliseconds < 1000
    ? `${Math.max(1, Math.round(milliseconds))} ms`
    : `${(milliseconds / 1000).toFixed(1)} s`;
}

export function connectionTestReason(
  reason?: ModelConnectionTestResult["reason"],
):
  | "connectionTestAuthentication"
  | "connectionTestRateLimited"
  | "connectionTestTimeout"
  | "connectionTestModelNotFound"
  | "connectionTestRequestFailed" {
  switch (reason) {
    case "authentication":
      return "connectionTestAuthentication";
    case "rateLimited":
      return "connectionTestRateLimited";
    case "timeout":
      return "connectionTestTimeout";
    case "modelNotFound":
      return "connectionTestModelNotFound";
    default:
      return "connectionTestRequestFailed";
  }
}

function cleanModelNames(names?: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(names ?? {}).flatMap(([model, name]) => {
      const trimmed = name.trim();
      return trimmed && trimmed !== model ? [[model, trimmed]] : [];
    }),
  );
}

export function ProviderForm({
  provider,
  pending,
  onSave,
  onCancel,
}: {
  provider?: PublicProvider;
  pending: boolean;
  onSave: (input: ProviderInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState<ProviderInput>(() =>
    provider
      ? {
          ...provider,
          apiKey: "",
          contextWindow: undefined,
          modelOverrides: {
            ...provider.modelOverrides,
            ...(provider.contextWindow
              ? {
                  [provider.model]: {
                    contextWindow: provider.contextWindow,
                    ...provider.modelOverrides?.[provider.model],
                  },
                }
              : {}),
          },
        }
      : {
          name: "",
          kind: "native",
          nativeProvider: "openai",
          model: "",
          apiKey: "",
        },
  );
  const [authenticated, setAuthenticated] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const codex = isCodexProvider(form);
  const [editingModel, setEditingModel] = useState(provider?.model ?? "");
  const [probeConfirm, setProbeConfirm] = useState(false);
  const [probing, setProbing] = useState(false);
  const [tests, setTests] = useState<
    Record<
      string,
      {
        pending: boolean;
        result?: ModelConnectionTestResult;
        error?: string;
      }
    >
  >({});
  const request = useRef<AbortController | null>(null);
  const testRequests = useRef(new Map<string, AbortController>());
  const clearTests = (id?: string) => {
    if (id === undefined) {
      for (const controller of testRequests.current.values())
        controller.abort();
      testRequests.current.clear();
    } else {
      testRequests.current.get(id)?.abort();
      testRequests.current.delete(id);
    }
    setTests((value) => {
      if (id === undefined) return {};
      if (!(id in value)) return value;
      const next = { ...value };
      delete next[id];
      return next;
    });
  };
  const configured = form.model ? configuredModelIds(form) : [];
  const addModel = (id: string) => {
    setForm((value) => ({
      ...value,
      model: value.model || id,
      models: [
        ...new Set([...(value.model ? configuredModelIds(value) : []), id]),
      ],
    }));
    setEditingModel(id);
  };
  const removeModel = (id: string) => {
    const remaining = configured.filter((model) => model !== id);
    setForm((value) => {
      const modelOverrides = { ...value.modelOverrides };
      delete modelOverrides[id];
      const modelNames = { ...value.modelNames };
      delete modelNames[id];
      return {
        ...value,
        model: value.model === id ? (remaining[0] ?? "") : value.model,
        models: remaining,
        modelOverrides,
        modelNames,
      };
    });
    clearTests(id);
    if (editingModel === id) setEditingModel(remaining[0] ?? "");
  };
  const [catalog, setCatalog] = useState<ProviderCatalog["providers"]>([]);
  const [remote, setRemote] = useState<ProviderModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<ProviderCatalog>("/providers/catalog", {
      signal: controller.signal,
    })
      .then((result) => {
        setCatalog(result.providers);
        if (!provider)
          setForm((value) => ({ ...value, name: value.name || "OpenAI" }));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(t("modelListFailed"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      request.current?.abort();
      for (const pendingTest of testRequests.current.values())
        pendingTest.abort();
      testRequests.current.clear();
    };
  }, []);
  const native = form.kind === "native";
  const preset = catalog.find((item) => item.id === form.nativeProvider);
  const models = native ? (preset?.models ?? []) : remote;
  const builtin = (
    native
      ? preset
      : catalog.find(
          (item) =>
            item.id === (form.kind === "anthropic" ? "anthropic" : "openai"),
        )
  )?.models.find((model) => model.id === editingModel);
  const automatic = {
    ...builtin,
    ...form.modelMetadata?.[editingModel],
    ...models.find((model) => model.id === editingModel),
  };
  const override = form.modelOverrides?.[editingModel] ?? {};
  const setOverride = (patch: Partial<ModelCapabilities>) =>
    setForm((value) => ({
      ...value,
      modelOverrides: {
        ...value.modelOverrides,
        [editingModel]: { ...value.modelOverrides?.[editingModel], ...patch },
      },
    }));
  const sameConnection =
    provider &&
    provider.kind === form.kind &&
    provider.nativeProvider === form.nativeProvider &&
    (provider.baseUrl || "") === (form.baseUrl || "");
  const connect = (input: ProviderInput) => {
    request.current?.abort();
    setRemote([]);
    setError("");
    clearTests();
    setAuthenticated(false);
    setAuthBusy(false);
    setForm(input);
    setEditingModel(input.model);
  };
  const setModelName = (id: string, name: string) =>
    setForm((value) => ({
      ...value,
      modelNames: { ...value.modelNames, [id]: name },
    }));
  const cleanProvider = (value: ProviderInput) => {
    const { modelNames: _ignored, ...rest } = value;
    const modelNames = cleanModelNames(value.modelNames);
    return Object.keys(modelNames).length ? { ...rest, modelNames } : rest;
  };
  const testConnection = async (id: string) => {
    testRequests.current.get(id)?.abort();
    const controller = new AbortController();
    testRequests.current.set(id, controller);
    setTests((value) => ({ ...value, [id]: { pending: true } }));
    try {
      const result = await api<ModelConnectionTestResult>("/providers/test", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          id: provider?.id,
          provider: { ...cleanProvider(form), model: id },
        }),
      });
      if (controller.signal.aborted) return;
      setTests((value) => ({ ...value, [id]: { pending: false, result } }));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setTests((value) => ({
        ...value,
        [id]: {
          pending: false,
          error:
            cause instanceof Error
              ? cause.message
              : t("connectionTestUnavailable"),
        },
      }));
    } finally {
      if (testRequests.current.get(id) === controller)
        testRequests.current.delete(id);
    }
  };
  const discover = async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setDiscovering(true);
    setError("");
    try {
      const result = await api<ProviderModelList>("/providers/discover", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          id: provider?.id,
          provider: {
            ...cleanProvider(form),
            models: form.model ? form.models : undefined,
          },
        }),
      });
      if (controller.signal.aborted) return;
      setRemote(result.models);
      const metadata = Object.fromEntries(
        result.models
          .filter((model) => model.source === "remote")
          .map((model) => [
            model.id,
            {
              contextWindow: model.contextWindow,
              maxTokens: model.maxTokens,
              input: model.input,
              thinkingLevels: model.thinkingLevels,
            },
          ]),
      );
      setForm((value) => ({
        ...value,
        modelMetadata: { ...value.modelMetadata, ...metadata },
      }));
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : t("modelListFailed"));
    } finally {
      if (!controller.signal.aborted) setDiscovering(false);
    }
  };
  const probe = async () => {
    setProbeConfirm(false);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setProbing(true);
    setError("");
    try {
      const result = await api<ModelProbeResult>("/providers/probe", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          id: provider?.id,
          provider: { ...cleanProvider(form), model: editingModel },
        }),
      });
      if (!controller.signal.aborted) {
        const accepted = result.results
          .filter((item) => item.status === "accepted")
          .map((item) => item.level);
        if (accepted.length) {
          const previous = override.thinkingLevels ??
            automatic.thinkingLevels ?? ["off"];
          const statuses = new Map(
            result.results.map((item) => [item.level, item.status]),
          );
          setOverride({
            thinkingLevels: thinkingLevelSchema.options.filter(
              (level) =>
                accepted.includes(level) ||
                (previous.includes(level) &&
                  statuses.get(level) !== "rejected"),
            ),
          });
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error ? cause.message : t("modelProbeFailed"),
        );
    } finally {
      if (!controller.signal.aborted) setProbing(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (codex && (!authenticated || authBusy)) return;
    void onSave(cleanProvider(form));
  };
  const levels = override.thinkingLevels ??
    automatic?.thinkingLevels ?? ["off"];
  const toggleLevel = (level: ThinkingLevel) => {
    const next = levels.includes(level)
      ? levels.filter((item) => item !== level)
      : [...levels, level];
    if (codex && !next.length) return;
    setOverride({ thinkingLevels: next.length ? next : ["off"] });
  };
  const numberPlaceholder = (value?: number) =>
    value
      ? `${t("automatic")} · ${value.toLocaleString()}`
      : t("capabilityUnknown");
  return (
    <form
      className={
        "provider-form text-[12px] leading-[20px] [border:1px_solid_var(--theme-border,_#eae0d7)] rounded-[9px] pt-[19px] pr-[19px] pb-[19px] pl-[19px] mt-[20px] [background:var(--theme-panel,_#fffcf7)]"
      }
      onSubmit={submit}
    >
      <div
        className={
          "form-heading flex items-center justify-between mb-[18px] [&_h4]:font-semibold [&_h4]:text-[16px] [&_h4]:leading-[24px] [&_h4]:mt-0 [&_h4]:mr-0 [&_h4]:mb-0 [&_h4]:ml-0 [&_h4]:text-ink"
        }
      >
        <h4>{provider ? t("editProvider") : t("addProvider")}</h4>
        <button
          type="button"
          className={
            "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
          }
          aria-label={t("cancelEdit")}
          onClick={onCancel}
        >
          <X size={16} />
        </button>
      </div>
      <fieldset
        className={
          "provider-fields min-w-0 mt-0 mr-0 mb-0 ml-0 pt-0 pr-0 pb-0 pl-0 [border:0]"
        }
        disabled={pending || discovering || probing}
      >
        <div
          className={
            "provider-mode flex gap-[4px] pt-[4px] pr-[4px] pb-[4px] pl-[4px] mb-[20px] rounded-[8px] bg-canvas [&_button]:flex-1 [&_button]:[border:0] [&_button]:rounded-[6px] [&_button]:pt-[8px] [&_button]:pr-[14px] [&_button]:pb-[8px] [&_button]:pl-[14px] [&_button]:text-ink [&_button]:bg-transparent [&_button[aria-pressed=true]]:bg-surface [&_button[aria-pressed=true]]:[box-shadow:0_1px_3px_var(--theme-shadow,_#53321d12)]"
          }
          role="group"
          aria-label={t("connectionType")}
        >
          <button
            type="button"
            aria-pressed={native}
            onClick={() =>
              connect({
                name: "OpenAI",
                kind: "native",
                nativeProvider: "openai",
                model: "",
                apiKey: "",
              })
            }
          >
            {t("presetProvider")}
          </button>
          <button
            type="button"
            aria-pressed={!native}
            onClick={() =>
              connect({
                name: "",
                kind: "openai-compatible",
                model: "",
                baseUrl: "",
                apiKey: "",
              })
            }
          >
            {t("customProvider")}
          </button>
        </div>
        <div
          className={
            "form-grid grid [grid-template-columns:1fr_1fr] gap-[18px_15px] [&_label]:flex [&_label]:flex-col [&_label]:gap-[8px] [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:text-ink [&_input]:text-[12px] [&_input]:pt-[10px] [&_input]:pr-[10px] [&_input]:pb-[10px] [&_input]:pl-[10px] [&_input]:bg-surface [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[5px] [&_input]:min-w-0 [&_input]:w-full [&_input]:text-ink [&_select]:text-[12px] [&_select]:pt-[10px] [&_select]:pr-[10px] [&_select]:pb-[10px] [&_select]:pl-[10px] [&_select]:bg-surface [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[5px] [&_select]:min-w-0 [&_select]:w-full [&_select]:text-ink [&_input::placeholder]:[color:var(--theme-muted,_#bcb0a4)] [@media_(max-width:_759px)]:[grid-template-columns:1fr]"
          }
        >
          {native ? (
            <label
              className={
                "full-width [grid-column:1/-1] [@media_(max-width:_759px)]:[grid-column:auto]"
              }
            >
              {t("presetProvider")}
              <Select
                label={t("presetProvider")}
                value={form.nativeProvider || ""}
                disabled={loading}
                searchable
                options={
                  loading
                    ? [{ value: "openai", label: "OpenAI" }]
                    : catalog.map((item) => ({
                        value: item.id,
                        label:
                          item.authType === "oauth"
                            ? t("codexSubscription")
                            : item.name,
                      }))
                }
                onChange={(value) => {
                  if (value === form.nativeProvider) return;
                  const selected = catalog.find((item) => item.id === value)!;
                  connect({
                    name: selected.name,
                    kind: "native",
                    nativeProvider: selected.id,
                    model: "",
                    apiKey: "",
                  });
                }}
              />
            </label>
          ) : (
            <>
              <label>
                {t("apiType")}
                <Select
                  label={t("apiType")}
                  value={form.kind}
                  options={[
                    {
                      value: "openai-compatible",
                      label: "OpenAI Chat Completions",
                    },
                    { value: "openai", label: "OpenAI Responses" },
                    { value: "anthropic", label: "Anthropic Messages" },
                  ]}
                  onChange={(value) =>
                    connect({
                      ...form,
                      kind: value as ProviderInput["kind"],
                      modelMetadata: undefined,
                      modelOverrides: undefined,
                    })
                  }
                />
              </label>
              <label>
                {t("name")}
                <input
                  required
                  maxLength={80}
                  value={form.name}
                  placeholder={t("namePlaceholder")}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              </label>
              <label
                className={
                  "full-width [grid-column:1/-1] [@media_(max-width:_759px)]:[grid-column:auto]"
                }
              >
                {t("apiUrl")}
                <input
                  type="url"
                  required
                  value={form.baseUrl || ""}
                  placeholder="https://api.example.com/v1"
                  onChange={(event) =>
                    connect({
                      ...form,
                      baseUrl: event.target.value,
                      modelMetadata: undefined,
                    })
                  }
                />
              </label>
            </>
          )}
          {codex ? (
            <CodexLogin
              onAuthenticated={(signedIn) => {
                clearTests();
                setAuthenticated(signedIn);
              }}
              onBusyChange={setAuthBusy}
            />
          ) : (
            <label
              className={
                "full-width [grid-column:1/-1] [@media_(max-width:_759px)]:[grid-column:auto]"
              }
            >
              {t("apiKey")}
              <input
                type="password"
                autoComplete="new-password"
                value={form.apiKey || ""}
                required={native && !(sameConnection && provider.hasApiKey)}
                placeholder={
                  sameConnection && provider.hasApiKey
                    ? t("keepKey")
                    : t("apiKey")
                }
                onChange={(event) => {
                  clearTests();
                  setForm({ ...form, apiKey: event.target.value });
                }}
              />
            </label>
          )}
          <label
            className={
              "full-width [grid-column:1/-1] [@media_(max-width:_759px)]:[grid-column:auto]"
            }
          >
            {t("addModel")}
            <div
              className={
                "provider-model-input flex gap-[8px] min-w-0 [&_input]:flex-1 [&_select]:flex-1 [&_.small-button]:shrink-0 [&_.small-button]:whitespace-nowrap [&_>_.select-control]:flex-1"
              }
            >
              <Select
                label={t("addModel")}
                value=""
                disabled={loading}
                searchable
                allowCustom={!native}
                placeholder={
                  native ? t("selectModel") : t("enterOrSelectModel")
                }
                options={models
                  .filter((model) => !configured.includes(model.id))
                  .map((model) => ({
                    value: model.id,
                    label: model.name,
                    description: model.name !== model.id ? model.id : undefined,
                  }))}
                onChange={addModel}
              />
              {!native && (
                <button
                  type="button"
                  className={
                    "small-button flex items-center justify-center gap-[4px] [background:var(--theme-panel,_#f4eee9)] [border:1px_solid_var(--theme-border,_#eae0d6)] rounded-[5px] pt-[6px] pr-[9px] pb-[6px] pl-[9px] whitespace-nowrap text-[12px] text-ink [&:disabled]:opacity-[1] [&:disabled]:[color:var(--theme-muted,_#998776)] [&:disabled]:bg-transparent [&:disabled]:[border-color:transparent] [&_>_svg]:block [&_>_svg]:shrink-0"
                  }
                  disabled={!form.baseUrl}
                  onClick={() => void discover()}
                >
                  <RefreshCw size={14} />
                  {t("fetchModels")}
                </button>
              )}
            </div>
          </label>
        </div>
        {configured.length > 0 && (
          <div
            className={"configured-models grid gap-[4px] mt-[16px]"}
            aria-label={t("configuredModels")}
          >
            {configured.map((id) => {
              const name = modelDisplayName(form, id);
              const test = tests[id];
              return (
                <div
                  className={
                    "configured-model min-w-0 [border:1px_solid_var(--border)] rounded-[8px] overflow-hidden"
                  }
                  key={id}
                >
                  <div
                    className={
                      "configured-model-row flex items-center gap-[8px] min-w-0 pt-[4px] pr-[8px] pb-[4px] pl-[8px] [&:has(.configured-model-name[aria-pressed=true])]:bg-accent-soft"
                    }
                  >
                    <button
                      type="button"
                      className={
                        "configured-model-name flex-1 min-w-0 text-left [border:0] bg-transparent pt-[8px] pr-0 pb-[8px] pl-0 text-[13px] leading-[20px] text-ink [&_span]:block [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap"
                      }
                      aria-pressed={editingModel === id}
                      onClick={() => {
                        setEditingModel(id);
                      }}
                      title={name === id ? id : `${name} · ${id}`}
                    >
                      <span>{name}</span>
                      {name !== id && (
                        <span
                          className={"text-[12px] leading-[18px] text-text"}
                        >
                          {id}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={
                        "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                      }
                      disabled={
                        test?.pending ||
                        (!native && !form.baseUrl) ||
                        (codex && (!authenticated || authBusy))
                      }
                      aria-label={`${t("testConnection")}: ${name}`}
                      title={t("testConnection")}
                      onClick={() => void testConnection(id)}
                    >
                      {test?.pending ? (
                        <LoaderCircle
                          size={16}
                          className={"spin animate-grimoire-spin"}
                        />
                      ) : (
                        <Plug size={16} />
                      )}
                    </button>
                    <button
                      type="button"
                      className={
                        "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0 configured-model-default shrink-0 text-[12px]"
                      }
                      aria-label={`${t("setDefaultModel")}: ${id}`}
                      aria-pressed={form.model === id}
                      onClick={() => setForm({ ...form, model: id })}
                    >
                      {form.model === id && <Check size={14} />}
                      {t(
                        form.model === id ? "defaultModel" : "setDefaultModel",
                      )}
                    </button>
                    <button
                      type="button"
                      className={
                        "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                      }
                      aria-label={`${t("removeModel")}: ${id}`}
                      onClick={() => removeModel(id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  {test && !test.pending && (test.result || test.error) && (
                    <p
                      className={
                        "connection-test-result mt-0 mr-0 mb-0 ml-0 pt-[6px] pr-[8px] pb-[8px] pl-[8px] text-[12px] leading-[18px] [border-top:1px_solid_var(--border)] " +
                        (test.result?.ok
                          ? "text-text"
                          : "[color:var(--theme-danger,_#a05f45)]")
                      }
                      role={test.result?.ok ? "status" : "alert"}
                    >
                      {test.result?.ok
                        ? t("connectionTestSuccess").replace(
                            "{duration}",
                            formatLatency(test.result.latencyMs),
                          )
                        : test.result
                          ? t("connectionTestFailed").replace(
                              "{reason}",
                              t(connectionTestReason(test.result.reason)),
                            )
                          : test.error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {editingModel && (
          <section
            className={
              "model-capabilities [&_>_.form-heading]:flex-wrap [&_>_.form-heading]:gap-[8px] [border-top:1px_solid_var(--border)] mt-[20px] pt-[18px] [&_.form-heading]:mb-[14px]"
            }
            aria-label={`${t("modelCapabilities")}: ${editingModel}`}
          >
            <div
              className={
                "form-heading flex items-center justify-between mb-[18px] [&_h4]:font-semibold [&_h4]:text-[16px] [&_h4]:leading-[24px] [&_h4]:mt-0 [&_h4]:mr-0 [&_h4]:mb-0 [&_h4]:ml-0 [&_h4]:text-ink"
              }
            >
              <h4>{t("modelCapabilities")}</h4>
              <div
                className={
                  "capability-actions flex items-center gap-[8px] flex-wrap"
                }
              >
                <button
                  type="button"
                  className={
                    "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                  }
                  onClick={() =>
                    setForm((value) => ({
                      ...value,
                      modelOverrides: {
                        ...value.modelOverrides,
                        [editingModel]: {},
                      },
                    }))
                  }
                >
                  {t("useAutomatic")}
                </button>
              </div>
            </div>
            <div
              className={
                "form-grid grid [grid-template-columns:1fr_1fr] gap-[18px_15px] [&_label]:flex [&_label]:flex-col [&_label]:gap-[8px] [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:text-ink [&_input]:text-[12px] [&_input]:pt-[10px] [&_input]:pr-[10px] [&_input]:pb-[10px] [&_input]:pl-[10px] [&_input]:bg-surface [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[5px] [&_input]:min-w-0 [&_input]:w-full [&_input]:text-ink [&_select]:text-[12px] [&_select]:pt-[10px] [&_select]:pr-[10px] [&_select]:pb-[10px] [&_select]:pl-[10px] [&_select]:bg-surface [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[5px] [&_select]:min-w-0 [&_select]:w-full [&_select]:text-ink [&_input::placeholder]:[color:var(--theme-muted,_#bcb0a4)] [@media_(max-width:_759px)]:[grid-template-columns:1fr]"
              }
            >
              <label>
                {t("modelDisplayName")}
                <input
                  maxLength={80}
                  value={
                    form.modelNames &&
                    Object.hasOwn(form.modelNames, editingModel)
                      ? form.modelNames[editingModel]
                      : editingModel
                  }
                  placeholder={editingModel}
                  onChange={(event) =>
                    setModelName(editingModel, event.target.value)
                  }
                />
              </label>
              <label>
                {t("modelId")}
                <input
                  readOnly
                  value={editingModel}
                  className={
                    "capability-model-id [color:var(--theme-text,_#77716a)]"
                  }
                />
              </label>
              <label>
                {t("contextWindowSize")}
                <input
                  type="number"
                  min={1}
                  max={10_000_000}
                  step={1}
                  value={override.contextWindow ?? ""}
                  placeholder={numberPlaceholder(automatic?.contextWindow)}
                  onChange={(event) =>
                    setOverride({
                      contextWindow: event.target.value
                        ? Number(event.target.value)
                        : undefined,
                    })
                  }
                />
              </label>
              <label>
                {t("maxOutputTokens")}
                <input
                  type="number"
                  min={1}
                  max={10_000_000}
                  step={1}
                  value={override.maxTokens ?? ""}
                  placeholder={numberPlaceholder(automatic?.maxTokens)}
                  onChange={(event) =>
                    setOverride({
                      maxTokens: event.target.value
                        ? Number(event.target.value)
                        : undefined,
                    })
                  }
                />
              </label>
              <label
                className={
                  "full-width [grid-column:1/-1] [@media_(max-width:_759px)]:[grid-column:auto]"
                }
              >
                {t("inputModalities")}
                <Select
                  label={t("inputModalities")}
                  value={
                    override.input?.includes("image")
                      ? "image"
                      : override.input
                        ? "text"
                        : "auto"
                  }
                  options={[
                    {
                      value: "auto",
                      label: `${t("automatic")} · ${automatic?.input ? (automatic.input.includes("image") ? t("textAndImages") : t("textOnly")) : t("capabilityUnknown")}`,
                    },
                    { value: "text", label: t("textOnly") },
                    { value: "image", label: t("textAndImages") },
                  ]}
                  onChange={(value) =>
                    setOverride({
                      input:
                        value === "auto"
                          ? undefined
                          : value === "image"
                            ? ["text", "image"]
                            : ["text"],
                    })
                  }
                />
              </label>
            </div>
            <fieldset
              className={
                "reasoning-levels pt-0 pr-0 pb-0 pl-0 mt-[18px] mr-0 mb-0 ml-0 [border:0] [&_legend]:pt-0 [&_legend]:pr-0 [&_legend]:pb-0 [&_legend]:pl-0 [&_legend]:text-[13px] [&_legend]:leading-[20px] [&_legend]:text-ink [&_legend_>_.text-button]:ml-[8px] [&_legend_>_.text-button]:text-[12px] [&_legend_>_.text-button]:align-middle [&_legend_span]:ml-[8px] [&_legend_span]:text-[12px] [&_legend_span]:text-muted [&_>_div]:flex [&_>_div]:flex-wrap [&_>_div]:gap-[6px] [&_>_div]:mt-[10px] [&_label]:flex [&_label]:items-center [&_label]:gap-[5px] [&_label]:pt-[8px] [&_label]:pr-[12px] [&_label]:pb-[8px] [&_label]:pl-[12px] [&_label]:[border:1px_solid_var(--border)] [&_label]:rounded-[8px] [&_label]:text-[12px] [&_label]:leading-[20px] [&_label]:text-ink [&_label]:cursor-pointer [&_input]:mt-0 [&_input]:mr-0 [&_input]:mb-0 [&_input]:ml-0 [&_input]:[accent-color:var(--accent)]"
              }
            >
              <legend>
                {t("thinkingDepth")}
                <button
                  type="button"
                  className={
                    "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                  }
                  disabled={codex && (!authenticated || authBusy)}
                  onClick={() => setProbeConfirm(true)}
                >
                  <FlaskConical size={14} />
                  {t("probeCapabilities")}
                </button>
                <span>
                  {override.thinkingLevels
                    ? t("manualCapabilities")
                    : automatic?.thinkingLevels
                      ? t("automatic")
                      : t("capabilityUnknown")}
                </span>
              </legend>
              <div>
                {thinkingLevelSchema.options.map((level) => (
                  <label key={level}>
                    <input
                      type="checkbox"
                      checked={levels.includes(level)}
                      disabled={
                        codex && !automatic.thinkingLevels?.includes(level)
                      }
                      onChange={() => toggleLevel(level)}
                    />
                    {levelLabels[level]}
                  </label>
                ))}
              </div>
            </fieldset>
          </section>
        )}
      </fieldset>
      {(error || discovering || probing) && (
        <p
          className={
            error
              ? "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
              : "provider-loading flex gap-[6px] items-center text-[12px] text-muted"
          }
          role="status"
        >
          {discovering || probing ? (
            <LoaderCircle size={14} className={"spin animate-grimoire-spin"} />
          ) : null}
          {error || t(probing ? "probingModel" : "loadingModels")}
        </p>
      )}
      <div className={"form-footer flex justify-end gap-[15px] mt-[18px]"}>
        <button
          type="button"
          className={
            "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
          }
          onClick={onCancel}
        >
          {t("cancel")}
        </button>
        <button
          className={
            "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[12px] rounded-[6px]"
          }
          disabled={
            pending ||
            discovering ||
            probing ||
            loading ||
            !form.model ||
            (codex && (!authenticated || authBusy))
          }
          type="submit"
        >
          {pending && (
            <LoaderCircle size={14} className={"spin animate-grimoire-spin"} />
          )}
          {t("saveProvider")}
        </button>
      </div>
      <ConfirmDialog
        open={probeConfirm}
        title={t("probeCapabilities")}
        description={t("modelProbeConfirm").replace("{model}", editingModel)}
        confirmLabel={t("startModelProbe")}
        pending={false}
        icon={FlaskConical}
        tone="primary"
        onCancel={() => setProbeConfirm(false)}
        onConfirm={() => void probe()}
      />
    </form>
  );
}
