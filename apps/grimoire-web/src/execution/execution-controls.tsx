import { useEffect, useRef, useState } from "react";
import {
  usePiRuntimeExtras,
  type PiHostUiResponse,
} from "@assistant-ui/react-pi";
import {
  Check,
  ChevronDown,
  Eye,
  ShieldCheck,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import type { ExecutionSettings, PermissionMode } from "@grimoire/core";
import { findUserQuestion } from "@grimoire/core";
import { UserQuestion } from "./user-question";
import { useWorkspace } from "../workspaces/context";
import { workspaceApi } from "../workspaces/api";
import { Select } from "../shared/ui/select";
import { Tooltip } from "../shared/ui/tooltip";
import { ConfirmDialog } from "../shared/ui/confirm-dialog";
import { useI18n } from "../i18n/i18n";
import { useUserPreferences } from "../settings/preferences";

export function ExecutionControls({
  ensureThread,
}: {
  ensureThread: () => Promise<string>;
}) {
  const { t } = useI18n();
  const workspace = useWorkspace();
  const { preferences } = useUserPreferences();
  const defaultMode = preferences.defaultPermissionMode;
  const { metadata, status, refresh } = usePiRuntimeExtras();
  const [execution, setExecution] = useState<ExecutionSettings>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmFullAccess, setConfirmFullAccess] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const modeTrigger = useRef<HTMLButtonElement>(null);
  const validId = metadata.id && !metadata.id.startsWith("__");
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    if (!confirmFullAccess) setError("");
    void workspaceApi<ExecutionSettings>(
      workspace.id,
      validId ? `/pi/threads/${metadata.id}/execution` : "/pi/execution",
      { signal: controller.signal },
    )
      .then((value) => {
        if (controller.signal.aborted) return;
        setExecution(value);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [metadata.id, pending, workspace.id, confirmFullAccess, defaultMode]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const labels: Record<PermissionMode, string> = {
    "read-only": t("permissionReadOnly"),
    workspace: t("permissionWorkspace"),
    full: t("permissionFull"),
  };
  const mode =
    execution?.mode ??
    (defaultMode === "read-only" ? "read-only" : "workspace");
  const icons = { "read-only": Eye, workspace: ShieldCheck, full: ShieldAlert };
  const ModeIcon = icons[mode];
  const select = async (mode: PermissionMode) => {
    const acknowledgeFullAccess = mode === "full";
    setPending(true);
    setError("");
    try {
      const id = await ensureThread();
      setExecution(
        await workspaceApi<ExecutionSettings>(
          workspace.id,
          `/pi/threads/${id}/execution`,
          {
            method: "PUT",
            body: JSON.stringify({ mode, acknowledgeFullAccess }),
          },
        ),
      );
      await refresh();
      setOpen(false);
      setConfirmFullAccess(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : t("requestFailed"));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={"execution-picker relative"} ref={root}>
      <Tooltip
        content={
          <>
            <strong>{labels[mode]}</strong>
            <span>
              {t(
                mode === "full"
                  ? "permissionFullHint"
                  : mode === "read-only"
                    ? "permissionReadOnlyHint"
                    : "permissionWorkspaceHint",
              )}
            </span>
          </>
        }
      >
        <button
          type="button"
          ref={modeTrigger}
          className={
            "execution-mode inline-flex items-center gap-[5px] text-ink text-[11px] whitespace-nowrap [border:0] bg-transparent cursor-pointer pt-[5px] pr-[7px] pb-[5px] pl-[7px] ml-[-7px] rounded-[6px] [&:hover]:bg-accent-soft [&:hover]:text-text [&[aria-expanded=true]]:bg-accent-soft [&[aria-expanded=true]]:text-text [@container_chat-pane_(max-width:_520px)]:grid [@container_chat-pane_(max-width:_520px)]:[place-items:center] [@container_chat-pane_(max-width:_520px)]:w-[32px] [@container_chat-pane_(max-width:_520px)]:h-[32px] [@container_chat-pane_(max-width:_520px)]:pt-0 [@container_chat-pane_(max-width:_520px)]:pr-0 [@container_chat-pane_(max-width:_520px)]:pb-0 [@container_chat-pane_(max-width:_520px)]:pl-0 [@container_chat-pane_(max-width:_520px)]:ml-0"
          }
          aria-label={`${t("permissions")}: ${labels[mode]}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ModeIcon size={16} aria-hidden="true" />
          <span
            className={
              "execution-label [@container_chat-pane_(max-width:_520px)]:hidden"
            }
          >
            {labels[mode]}
          </span>
          <ChevronDown
            size={11}
            className={`execution-chevron [@container_chat-pane_(max-width:_520px)]:hidden ${open ? "chevron-open [transform:rotate(180deg)]" : ""}`}
            aria-hidden="true"
          />
        </button>
      </Tooltip>
      {open && (
        <div
          className={
            "execution-menu absolute left-[-7px] bottom-[calc(100%_+_12px)] z-[30] w-[182px] pt-[5px] pr-[5px] pb-[5px] pl-[5px] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] [&_button]:flex [&_button]:items-center [&_button]:gap-[8px] [&_button]:pt-[9px] [&_button]:pr-[10px] [&_button]:pb-[9px] [&_button]:pl-[10px] [&_button]:w-full [&_button]:[border:0] [&_button]:rounded-[var(--menu-row-radius)] [&_button]:bg-transparent [&_button]:text-ink [&_button]:text-left [&_button]:cursor-pointer [&_button]:text-[12px] [&_button_>_svg]:shrink-0 [&_button_>_svg]:text-muted [&_button_span]:flex-1 [&_button:hover:not(:disabled)]:bg-accent-soft [&_button[aria-checked=true]]:bg-accent-soft [&_button[aria-checked=true]_>_svg]:text-accent [&_button:disabled]:opacity-[0.45] [&_button:disabled]:cursor-not-allowed [&_p]:text-[11px] [&_p]:leading-[1.6] [&_p]:mt-[8px] [&_p]:mr-[10px] [&_p]:mb-[8px] [&_p]:ml-[10px] [&_p]:text-text"
          }
          role="menu"
          aria-label={t("permissions")}
        >
          {(["read-only", "workspace", "full"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={execution?.mode === mode}
              disabled={
                pending ||
                !execution ||
                (mode === "full" && !execution.fullAccessAvailable)
              }
              title={t(
                mode === "full"
                  ? "permissionFullHint"
                  : mode === "read-only"
                    ? "permissionReadOnlyHint"
                    : "permissionWorkspaceHint",
              )}
              onClick={() => {
                if (mode === "full" && execution?.mode !== "full") {
                  setOpen(false);
                  setError("");
                  setConfirmFullAccess(true);
                } else void select(mode);
              }}
            >
              {(() => {
                const Icon = icons[mode];
                return <Icon size={14} />;
              })()}
              <span>{labels[mode]}</span>
              {execution?.mode === mode && <Check size={14} />}
            </button>
          ))}
          {status === "running" && <p>{t("permissionChangeHint")}</p>}
          {!execution?.shellAvailable && (
            <p>
              <TriangleAlert size={12} /> {t("sandboxUnavailable")}
            </p>
          )}
          {error && (
            <p
              className={"error-text [color:var(--theme-danger,_#a05f45)]"}
              role="alert"
            >
              {error}
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmFullAccess}
        title={t("permissionFull")}
        description={t("permissionFullConfirm")}
        confirmLabel={t("enableFullAccess")}
        pending={pending}
        error={error}
        icon={ShieldAlert}
        tone="primary"
        onCancel={() => {
          setConfirmFullAccess(false);
          requestAnimationFrame(() => modeTrigger.current?.focus());
        }}
        onConfirm={() => void select("full")}
      />
    </div>
  );
}

export function ApprovalRequests() {
  const { t } = useI18n();
  const { allHostUiRequests, respondToHostUiRequest, state } =
    usePiRuntimeExtras();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const answer = async (response: PiHostUiResponse) => {
    const requestId = response.requestId;
    setPending(requestId);
    setError("");
    try {
      await respondToHostUiRequest(response);
    } catch (error) {
      setError(error instanceof Error ? error.message : t("requestFailed"));
    } finally {
      setPending(undefined);
    }
  };
  return (
    <div
      className={"approval-requests max-h-[44vh] overflow-auto"}
      aria-live="polite"
    >
      {allHostUiRequests.map((request) => {
        const question =
          request.kind === "input"
            ? findUserQuestion(state.messages, request.toolCallId)
            : undefined;
        if (question)
          return (
            <UserQuestion
              key={request.id}
              requestId={request.id}
              question={question}
              respond={respondToHostUiRequest}
            />
          );
        return (
          <section
            className={
              "approval-card mt-0 mr-0 mb-[12px] ml-0 [border:1px_solid_var(--theme-warning-border,_#c99770)] rounded-[14px] pt-[16px] pr-[16px] pb-[16px] pl-[16px] [background:var(--theme-warning-soft,_#fff8ed)] [color:var(--theme-ink,_#574636)] [&_strong]:flex [&_strong]:gap-[8px] [&_strong]:items-center [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere] [&_pre]:max-h-[220px] [&_pre]:overflow-auto [&_pre]:text-[12px] [&_p]:text-text [&_p]:text-[12px]"
            }
            key={request.id}
          >
            <strong>
              <ShieldCheck size={16} />
              {request.kind === "confirm"
                ? t("approvalRequired")
                : request.title}
            </strong>
            {request.kind === "confirm" && <pre>{request.message}</pre>}
            {request.kind === "input" && (
              <input
                className={
                  "host-ui-input w-full mt-[12px] mr-0 mb-[12px] ml-0 pt-[10px] pr-[10px] pb-[10px] pl-[10px] [border:1px_solid_var(--border)] rounded-[8px] bg-surface text-ink [font-family:inherit] [font-size:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit]"
                }
                aria-label={request.title}
                placeholder={request.placeholder}
                value={values[request.id] ?? ""}
                onChange={(e) =>
                  setValues({ ...values, [request.id]: e.target.value })
                }
              />
            )}
            {request.kind === "editor" && (
              <textarea
                className={
                  "host-ui-input w-full mt-[12px] mr-0 mb-[12px] ml-0 pt-[10px] pr-[10px] pb-[10px] pl-[10px] [border:1px_solid_var(--border)] rounded-[8px] bg-surface text-ink [font-family:inherit] [font-size:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit]"
                }
                rows={4}
                aria-label={request.title}
                value={values[request.id] ?? request.prefill ?? ""}
                onChange={(e) =>
                  setValues({ ...values, [request.id]: e.target.value })
                }
              />
            )}
            {request.kind === "select" && (
              <Select
                label={request.title}
                value={values[request.id] ?? ""}
                disabled={pending === request.id}
                placeholder={t("selectOption")}
                options={request.options.map((option) => ({
                  value: option,
                  label: option,
                }))}
                onChange={(value) =>
                  setValues({ ...values, [request.id]: value })
                }
              />
            )}

            <div
              className={
                "approval-actions flex justify-end gap-[8px] [&_button]:[border:1px_solid_var(--theme-warning-border,_#d7b99d)] [&_button]:rounded-[8px] [&_button]:pt-[8px] [&_button]:pr-[15px] [&_button]:pb-[8px] [&_button]:pl-[15px] [&_button]:[background:var(--theme-warning-soft,_#fcf8f2)] [&_button]:text-ink [&_button]:cursor-pointer [&_.primary-button]:[background:var(--theme-primary,_#a95f40)] [&_.primary-button]:[color:var(--theme-on-accent,_white)] [&_button:disabled]:opacity-[0.5]"
              }
            >
              <button
                type="button"
                disabled={pending === request.id}
                onClick={() =>
                  void answer(
                    request.kind === "confirm"
                      ? { requestId: request.id, confirmed: false }
                      : { requestId: request.id, dismissed: true },
                  )
                }
              >
                {request.kind === "confirm" ? t("deny") : t("cancel")}
              </button>
              <button
                type="button"
                className={
                  "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[11px] rounded-[6px]"
                }
                disabled={
                  pending === request.id ||
                  (request.kind === "select" && !values[request.id])
                }
                onClick={() =>
                  void answer(
                    request.kind === "confirm"
                      ? { requestId: request.id, confirmed: true }
                      : {
                          requestId: request.id,
                          value:
                            values[request.id] ??
                            (request.kind === "editor"
                              ? (request.prefill ?? "")
                              : ""),
                        },
                  )
                }
              >
                {request.kind === "confirm"
                  ? t("approveOnce")
                  : t("continueAction")}
              </button>
            </div>
          </section>
        );
      })}
      {error && (
        <p
          className={"error-text [color:var(--theme-danger,_#a05f45)]"}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}
