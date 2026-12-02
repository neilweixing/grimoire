import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
  const menu = useRef<HTMLDivElement>(null);
  const descriptionId = useId();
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
  useLayoutEffect(() => {
    if (!open || !root.current || !menu.current) return;
    const place = () => {
      const anchor = root.current!.getBoundingClientRect();
      const pane = root
        .current!.closest(".thread")
        ?.getBoundingClientRect() ?? {
        left: 0,
        right: window.innerWidth,
        width: window.innerWidth,
        top: 0,
      };
      const width = Math.min(340, Math.max(0, pane.width - 24));
      const left = Math.max(
        pane.left + 12,
        Math.min(anchor.left - 7, pane.right - width - 12),
      );
      Object.assign(menu.current!.style, {
        left: `${left - anchor.left}px`,
        width: `${width}px`,
        maxHeight: `${Math.max(0, Math.min(420, anchor.top - pane.top - 20))}px`,
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const selected = root.current?.querySelector<HTMLButtonElement>(
      '[role="menuitemradio"][aria-checked="true"]:not(:disabled)',
    );
    (
      selected ??
      root.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"]:not(:disabled)',
      )
    )?.focus({ preventScroll: true });
    const close = (event: PointerEvent | FocusEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        modeTrigger.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", close);
    };
  }, [open, execution?.mode, execution?.fullAccessAvailable]);
  const labels: Record<PermissionMode, string> = {
    "read-only": t("permissionReadOnly"),
    workspace: t("permissionWorkspace"),
    full: t("permissionFull"),
  };
  const descriptions: Record<PermissionMode, string> = {
    "read-only": t("permissionReadOnlyHint"),
    workspace: t("permissionWorkspaceHint"),
    full: t("permissionFullHint"),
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
      modeTrigger.current?.focus({ preventScroll: true });
    } catch (error) {
      setError(error instanceof Error ? error.message : t("requestFailed"));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={"execution-picker relative"} ref={root}>
      <button
        type="button"
        ref={modeTrigger}
        className={
          "execution-mode inline-flex items-center gap-[5px] text-ink text-[12px] leading-[20px] min-h-[32px] whitespace-nowrap [border:0] bg-transparent cursor-pointer pt-[5px] pr-[7px] pb-[5px] pl-[7px] ml-[-7px] rounded-[8px] [&:hover]:bg-accent-soft [&:hover]:text-text [&[aria-expanded=true]]:bg-accent-soft [&[aria-expanded=true]]:text-text [@container_chat-pane_(max-width:_520px)]:grid [@container_chat-pane_(max-width:_520px)]:[place-items:center] [@container_chat-pane_(max-width:_520px)]:w-[32px] [@container_chat-pane_(max-width:_520px)]:h-[32px] [@container_chat-pane_(max-width:_520px)]:pt-0 [@container_chat-pane_(max-width:_520px)]:pr-0 [@container_chat-pane_(max-width:_520px)]:pb-0 [@container_chat-pane_(max-width:_520px)]:pl-0 [@container_chat-pane_(max-width:_520px)]:ml-0"
        }
        aria-label={`${t("permissions")}: ${labels[mode]}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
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
      {open && (
        <div
          ref={menu}
          className={
            "execution-menu absolute left-[-7px] bottom-[calc(100%_+_12px)] z-[30] w-[340px] overflow-y-auto p-[5px] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] [&_p]:text-[12px] [&_p]:leading-[18px] [&_p]:my-[8px] [&_p]:mx-[12px] [&_p]:text-text"
          }
          role="menu"
          aria-label={t("permissions")}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
            )
              return;
            event.preventDefault();
            const items = [
              ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[role="menuitemradio"]:not(:disabled)',
              ),
            ];
            const index = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (index +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      items.length) %
                    items.length;
            items[next]?.focus();
          }}
        >
          <div className="px-[12px] py-[8px] text-text text-[12px] leading-[18px]">
            {t("permissions")}
          </div>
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
              aria-label={labels[mode]}
              aria-describedby={`${descriptionId}-${mode}`}
              className="flex items-start gap-[10px] w-full rounded-[var(--menu-row-radius)] bg-transparent px-[12px] py-[10px] text-left text-ink hover:bg-accent-soft aria-checked:bg-accent-soft aria-checked:text-accent disabled:opacity-[0.45] disabled:cursor-not-allowed"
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
                return <Icon size={16} className="mt-[2px] shrink-0" />;
              })()}
              <span className="flex flex-1 min-w-0 flex-col gap-[2px]">
                <span className="text-[13px] leading-[20px]">
                  {labels[mode]}
                </span>
                <span
                  id={`${descriptionId}-${mode}`}
                  className="text-text text-[12px] leading-[18px]"
                >
                  {descriptions[mode]}
                </span>
              </span>
              <span className="flex items-center justify-center shrink-0 w-[16px] h-[20px] text-accent">
                {execution?.mode === mode && <Check size={14} />}
              </span>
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
