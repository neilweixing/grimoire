import { useEffect, useState, type FormEvent } from "react";
import {
  Layers,
  ChevronRight,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { IntegrationConfig, IntegrationSnapshot } from "@grimoire/core";
import { useI18n } from "../i18n/i18n";

import { api } from "../shared/api/api";

export function IntegrationSettings({
  section,
}: {
  section: "mcp" | "skills";
}) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<IntegrationSnapshot>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [server, setServer] = useState("");
  const request = async (
    method = "GET",
    config?: IntegrationConfig,
    reload = false,
  ) => {
    setPending(true);
    setError("");
    try {
      const value = await api<IntegrationSnapshot>(
        `/integrations${reload ? "/reload" : ""}`,
        { method, ...(config ? { body: JSON.stringify(config) } : {}) },
      );
      setSnapshot(value);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : t("requestFailed"));
      return false;
    } finally {
      setPending(false);
    }
  };
  useEffect(() => {
    void request();
  }, []);
  const edit = (key = "") => {
    setEditing(key);
    setName(key);
    setServer(
      JSON.stringify(
        snapshot?.config.mcp.mcpServers[key] ?? {
          url: "https://example.com/mcp",
          exposure: "direct",
        },
        null,
        2,
      ),
    );
  };
  const saveServer = async (event: FormEvent) => {
    event.preventDefault();
    if (!snapshot) return;
    try {
      const config = structuredClone(snapshot.config);
      const parsed = JSON.parse(server);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error(t("invalidMcpConfig"));
      if (editing && editing !== name) delete config.mcp.mcpServers[editing];
      config.mcp.mcpServers[name] = parsed;
      if (await request("PUT", config)) setEditing(null);
    } catch {
      setError(t("invalidMcpConfig"));
    }
  };
  // Untagged entries come from older agents without source labels; keep them
  // visible on both tabs like before.
  const issues = snapshot?.diagnostics ?? [];
  const mcpIssues = issues.filter(
    (issue) => !issue.source || issue.source === "mcp",
  );
  const skillIssues = issues.filter(
    (issue) => !issue.source || issue.source === "skills",
  );
  const renderIssues = (list: typeof issues, keyPrefix: string) =>
    list.map((issue, index) => (
      <p
        className={
          "error-banner flex flex-col items-start gap-[2px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
        }
        key={`${keyPrefix}-${index}`}
        role="alert"
      >
        <span className="[overflow-wrap:anywhere]">{issue.message}</span>
        {issue.path ? (
          <span className="[overflow-wrap:anywhere] opacity-75">
            {issue.path}
          </span>
        ) : null}
      </p>
    ));
  return (
    <div className={"integration-settings text-[12px] leading-[20px]"}>
      <div
        className={
          "integration-toolbar flex items-center justify-between gap-[12px] mb-[18px] text-[12px]"
        }
      >
        <button
          className={
            "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
          }
          disabled={pending}
          onClick={() => void request("POST", undefined, true)}
        >
          <RefreshCw
            size={14}
            className={pending ? "spin animate-grimoire-spin" : ""}
          />
          {t("reloadIntegrations")}
        </button>
      </div>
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
      {snapshot?.pendingReloads ? (
        <p
          className={
            "form-note flex items-start gap-[5px] text-[12px] text-text leading-[18px] mt-[17px] mr-0 mb-[17px] ml-0 [&_svg]:shrink-0 [&_svg]:mt-[2px]"
          }
        >
          {t("integrationPending")}
        </p>
      ) : null}
      {!snapshot && pending && (
        <LoaderCircle size={18} className={"spin animate-grimoire-spin"} />
      )}
      {section === "mcp" && snapshot && (
        <>
          <button
            className={
              "add-provider w-full flex items-center justify-center gap-[7px] bg-surface [border:1px_dashed_var(--theme-border,_#d7ccc1)] pt-[14px] pr-[14px] pb-[14px] pl-[14px] text-ink rounded-[8px] text-[12px] mt-[16px]"
            }
            disabled={pending}
            onClick={() => edit()}
          >
            <Plus size={15} />
            {t("addMcp")}
          </button>
          {Object.entries(snapshot.config.mcp.mcpServers).length === 0 && (
            <p
              className={
                "integration-empty text-center pt-[30px] pr-[10px] pb-[30px] pl-[10px] text-text text-[12px] leading-[18px]"
              }
            >
              {t("noMcpServers")}
            </p>
          )}
          {Object.entries(snapshot.config.mcp.mcpServers).map(
            ([key, value]) => {
              const tools = snapshot.tools.filter((tool) =>
                tool.name.startsWith(`mcp__${key.replace(/-/g, "_")}__`),
              );
              const toolCount = t("discoveredTools").replace(
                "{count}",
                String(tools.length),
              );
              return (
                <div
                  className={
                    "integration-card flex flex-wrap items-center gap-x-[12px] gap-y-[8px] pt-[16px] pr-0 pb-[16px] pl-0 [border-bottom:1px_solid_var(--border)] text-[12px] [&_>_svg]:shrink-0 [&_>_svg]:text-muted"
                  }
                  key={key}
                >
                  <div
                    className={
                      "integration-card-info flex-1 min-w-0 [&_strong]:text-ink [&_strong]:font-medium [&_strong]:text-[13px] [&_strong]:leading-[20px] [&_strong]:[overflow-wrap:anywhere] [&_p]:mt-[6px] [&_p]:mr-0 [&_p]:mb-[6px] [&_p]:ml-0 [&_p]:text-text [&_p]:leading-[18px] [&_p]:[overflow-wrap:anywhere] [&_.field-hint]:text-[12px] [&_code]:text-muted [&_code]:text-[12px]"
                    }
                  >
                    <strong>{key}</strong>
                    <p>{String(value.url || value.command || "")}</p>
                  </div>
                  <button
                    className={
                      "preference-switch shrink-0 w-[38px] h-[23px] pt-[3px] pr-[3px] pb-[3px] pl-[3px] rounded-[20px] [background:var(--theme-disabled,_#d8cdc2)] [transition:background_0.15s] [&_>_span]:block [&_>_span]:w-[17px] [&_>_span]:h-[17px] [&_>_span]:rounded-[50%] [&_>_span]:[background:var(--switch-thumb,_var(--surface))] [&_>_span]:[box-shadow:0_1px_3px_var(--theme-shadow,_#40383020)] [&_>_span]:[transition:transform_0.15s] [&.is-on]:bg-accent [&[aria-checked=true]]:bg-accent [&.is-on_>_span]:[transform:translateX(15px)] [&.is-on_>_span]:[background:var(--switch-thumb-on,_var(--surface))] [&[aria-checked=true]_>_span]:[transform:translateX(15px)] [&[aria-checked=true]_>_span]:[background:var(--switch-thumb-on,_var(--surface))]"
                    }
                    role="switch"
                    aria-checked={value.enabled !== false}
                    aria-label={`${t("enabled")}: ${key}`}
                    disabled={pending}
                    onClick={() =>
                      void request("PUT", {
                        ...snapshot.config,
                        mcp: {
                          ...snapshot.config.mcp,
                          mcpServers: {
                            ...snapshot.config.mcp.mcpServers,
                            [key]: {
                              ...value,
                              enabled: value.enabled === false,
                            },
                          },
                        },
                      })
                    }
                  >
                    <span />
                  </button>
                  <button
                    className={
                      "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                    }
                    aria-label={`${t("edit")}: ${key}`}
                    disabled={pending}
                    onClick={() => edit(key)}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className={
                      "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
                    }
                    aria-label={`${t("remove")}: ${key}`}
                    disabled={pending}
                    onClick={() => {
                      const config = structuredClone(snapshot.config);
                      delete config.mcp.mcpServers[key];
                      void request("PUT", config);
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                  {tools.length > 0 ? (
                    <details className="integration-tools group w-full min-w-0">
                      <summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-[6px] rounded-[4px] text-[12px] leading-[20px] text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
                        <ChevronRight
                          size={14}
                          aria-hidden="true"
                          className="shrink-0 text-muted group-open:rotate-90"
                        />
                        {toolCount}
                      </summary>
                      <dl className="mt-[12px] mb-0 space-y-[12px]">
                        {tools.map((tool) => (
                          <div
                            key={tool.name}
                            className="[overflow-wrap:anywhere]"
                          >
                            <dt className="text-[13px] leading-[20px] font-medium text-ink">
                              {tool.name}
                            </dt>
                            {tool.description && (
                              <dd className="mt-[4px] ml-0 whitespace-pre-wrap text-[12px] leading-[18px] text-text">
                                {tool.description}
                              </dd>
                            )}
                          </div>
                        ))}
                      </dl>
                    </details>
                  ) : (
                    <p className="m-0 w-full text-[12px] leading-[18px] text-text">
                      {toolCount}
                    </p>
                  )}
                </div>
              );
            },
          )}
          {renderIssues(mcpIssues, "mcp")}
          {editing !== null && (
            <form
              className={
                "integration-form mt-[18px] mr-0 mb-[18px] ml-0 pt-[16px] pr-[16px] pb-[16px] pl-[16px] [border:1px_solid_var(--border)] rounded-[10px] [&_label]:flex [&_label]:flex-col [&_label]:gap-[8px] [&_label]:mb-[12px] [&_label]:text-[13px] [&_label]:leading-[20px] [&_input]:w-full [&_input]:min-w-0 [&_input]:pt-[10px] [&_input]:pr-[12px] [&_input]:pb-[10px] [&_input]:pl-[12px] [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[8px] [&_input]:bg-surface [&_input]:text-ink [&_input]:[font-family:inherit] [&_input]:[font-size:12px] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_textarea]:w-full [&_textarea]:min-w-0 [&_textarea]:pt-[10px] [&_textarea]:pr-[12px] [&_textarea]:pb-[10px] [&_textarea]:pl-[12px] [&_textarea]:[border:1px_solid_var(--border)] [&_textarea]:rounded-[8px] [&_textarea]:bg-surface [&_textarea]:text-ink [&_textarea]:[font-family:inherit] [&_textarea]:[font-size:12px] [&_textarea]:[font-weight:inherit] [&_textarea]:[font-style:inherit] [&_textarea]:leading-[1.6] [&_textarea]:resize-y [&_.config-editor]:[font-family:ui-monospace,_monospace] [&_.config-editor]:text-[12px]"
              }
              onSubmit={saveServer}
            >
              <label>
                {t("name")}
                <input
                  required
                  pattern="[a-zA-Z0-9_-]+"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                {t("mcpServerConfig")}
                <textarea
                  className="config-editor"
                  spellCheck={false}
                  rows={10}
                  value={server}
                  onChange={(e) => setServer(e.target.value)}
                />
              </label>

              <div
                className={"form-footer flex justify-end gap-[15px] mt-[18px]"}
              >
                <button
                  className={
                    "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
                  }
                  type="button"
                  onClick={() => setEditing(null)}
                >
                  {t("cancel")}
                </button>
                <button
                  className={
                    "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[12px] rounded-[6px]"
                  }
                  disabled={pending}
                >
                  {t("save")}
                </button>
              </div>
            </form>
          )}
        </>
      )}
      {section === "skills" && snapshot && (
        <>
          {snapshot.skills.length === 0 && (
            <p
              className={
                "integration-empty text-center pt-[30px] pr-[10px] pb-[30px] pl-[10px] text-text text-[12px] leading-[18px]"
              }
            >
              {t("noSkills")}
            </p>
          )}
          {snapshot.skills.map((skill) => (
            <div
              key={skill.name}
              className={
                "integration-card flex items-center gap-[12px] pt-[16px] pr-0 pb-[16px] pl-0 [border-bottom:1px_solid_var(--border)] text-[12px] [&_>_svg]:shrink-0 [&_>_svg]:text-muted"
              }
            >
              <Layers size={16} />
              <div
                className={
                  "integration-card-info flex-1 min-w-0 [&_strong]:text-ink [&_strong]:font-medium [&_strong]:text-[13px] [&_strong]:leading-[20px] [&_strong]:[overflow-wrap:anywhere] [&_p]:mt-[6px] [&_p]:mr-0 [&_p]:mb-[6px] [&_p]:ml-0 [&_p]:text-text [&_p]:leading-[18px] [&_p]:[overflow-wrap:anywhere] [&_.field-hint]:text-[12px] [&_code]:text-muted [&_code]:text-[12px]"
                }
              >
                <strong>{skill.name}</strong>
                <p className="text-[12px] text-text leading-[18px]">
                  {skill.description}
                </p>
              </div>
              <button
                className={
                  "preference-switch shrink-0 w-[38px] h-[23px] pt-[3px] pr-[3px] pb-[3px] pl-[3px] rounded-[20px] [background:var(--theme-disabled,_#d8cdc2)] [transition:background_0.15s] [&_>_span]:block [&_>_span]:w-[17px] [&_>_span]:h-[17px] [&_>_span]:rounded-[50%] [&_>_span]:[background:var(--switch-thumb,_var(--surface))] [&_>_span]:[box-shadow:0_1px_3px_var(--theme-shadow,_#40383020)] [&_>_span]:[transition:transform_0.15s] [&.is-on]:bg-accent [&[aria-checked=true]]:bg-accent [&.is-on_>_span]:[transform:translateX(15px)] [&.is-on_>_span]:[background:var(--switch-thumb-on,_var(--surface))] [&[aria-checked=true]_>_span]:[transform:translateX(15px)] [&[aria-checked=true]_>_span]:[background:var(--switch-thumb-on,_var(--surface))]"
                }
                role="switch"
                aria-label={`${t("enabled")}: ${skill.name}`}
                aria-checked={skill.enabled}
                disabled={pending}
                onClick={() =>
                  void request("PUT", {
                    ...snapshot.config,
                    disabledSkills: skill.enabled
                      ? [...snapshot.config.disabledSkills, skill.name]
                      : snapshot.config.disabledSkills.filter(
                          (n) => n !== skill.name,
                        ),
                  })
                }
              >
                <span />
              </button>
            </div>
          ))}
          {renderIssues(skillIssues, "skills")}
        </>
      )}
    </div>
  );
}
