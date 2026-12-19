import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useId,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowUpCircle,
  Check,
  Download,
  LoaderCircle,
  Settings2,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/i18n";

import type { DesktopUpdateState, DesktopUpdateCommand } from "@grimoire/core";
type Updates = {
  state: DesktopUpdateState | null;
  command: (
    command: DesktopUpdateCommand,
  ) => Promise<DesktopUpdateState | null>;
  showDownloaded: () => void;
};
const Context = createContext<Updates>({
  state: null,
  command: async () => null,
  showDownloaded() {},
});
export const useDesktopUpdates = () => useContext(Context);

export function DesktopUpdatesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const announced = useRef<string | null>(null);
  const [commandError, setCommandError] = useState(false);
  useEffect(() => {
    const bridge = window.grimoireDesktop?.updates;
    if (!bridge) return;
    let active = true;
    const stop = bridge.onState((next) => {
      if (active) setState(next);
    });
    void bridge
      .command({ action: "state" })
      .then((next) => {
        if (active) setState(next);
      })
      .catch(() => {});
    return () => {
      active = false;
      stop();
    };
  }, []);
  useEffect(() => {
    if (
      state?.phase === "downloaded" &&
      announced.current !== state.availableVersion
    ) {
      announced.current = state.availableVersion;
      setDialogOpen(true);
    }
  }, [state?.phase, state?.availableVersion]);
  const command = useCallback(async (request: DesktopUpdateCommand) => {
    setCommandError(false);
    try {
      const next = await window.grimoireDesktop?.updates?.command(request);
      if (next) setState(next);
      return next ?? null;
    } catch {
      setCommandError(true);
      return null;
    }
  }, []);
  const check = useCallback(async () => {
    setDialogOpen(true);
    setChecking(true);
    await command({ action: "check" });
    setChecking(false);
  }, [command]);
  useEffect(
    () => window.grimoireDesktop?.updates?.onCheck(() => void check()),
    [check],
  );
  return (
    <Context.Provider
      value={{ state, command, showDownloaded: () => setDialogOpen(true) }}
    >
      {children}
      {dialogOpen && (
        <UpdateDialog
          state={state}
          checking={checking}
          error={commandError}
          onClose={() => setDialogOpen(false)}
          onAction={(action) => {
            if (action === "check") void check();
            else void command({ action });
          }}
        />
      )}
    </Context.Provider>
  );
}

function updateDialogContent(
  state: DesktopUpdateState | null,
  phase: DesktopUpdateState["phase"] | undefined,
  t: ReturnType<typeof useI18n>["t"],
): {
  title: string;
  description: string;
  icon: typeof Check;
  action?: DesktopUpdateCommand["action"];
  label?: string;
} {
  const description = state
    ? t("currentVersion").replace("{version}", state.currentVersion)
    : "";
  const version = state?.availableVersion ?? "";
  switch (phase) {
    case "checking":
      return { title: t("updateChecking"), description, icon: LoaderCircle };
    case "up-to-date":
      return { title: t("updateCurrent"), description, icon: Check };
    case "available":
      return {
        title: t("updateVersionAvailable").replace("{version}", version),
        description: state?.releaseNotes || description,
        icon: Download,
        action: "download",
        label: t("downloadUpdate"),
      };
    case "downloading":
      return {
        title: t("updateDownloading").replace(
          "{percent}",
          String(Math.round(state?.percent ?? 0)),
        ),
        description,
        icon: LoaderCircle,
      };
    case "downloaded": {
      const automatic =
        state?.capability === "automatic" ||
        state?.capability === "macos-local";
      return {
        title: t("updateDownloadedTitle").replace("{version}", version),
        description: t(
          automatic ? "updateOnQuitMessage" : "updateManualMessage",
        ),
        icon: Check,
        action: automatic ? "quit" : "open-installer",
        label: t(automatic ? "restartAndUpdate" : "openUpdateInstaller"),
      };
    }
    case "installing":
      return { title: t("updateInstalling"), description, icon: LoaderCircle };
    case "error":
      return {
        title: t("checkUpdates"),
        description,
        icon: ArrowUpCircle,
        action: "check",
        label: t("checkUpdates"),
      };
    default:
      return {
        title: t("checkUpdates"),
        description: t("updatesDevelopment"),
        icon: ArrowUpCircle,
      };
  }
}

function UpdateDialog({
  state,
  checking,
  error,
  onClose,
  onAction,
}: {
  state: DesktopUpdateState | null;
  checking: boolean;
  error: boolean;
  onClose: () => void;
  onAction: (action: DesktopUpdateCommand["action"]) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    cancelRef.current?.focus();
    const dialog = ref.current;
    return () => dialog?.close();
  }, []);
  const phase = checking
    ? "checking"
    : error && state?.phase !== "downloaded"
      ? "error"
      : state?.phase;
  const {
    title,
    description,
    icon: Icon,
    action,
    label,
  } = updateDialogContent(state, phase, t);
  const failed = error || phase === "error";
  return (
    <dialog
      ref={ref}
      className={
        "project-dialog [&_.folder-path-control_input]:flex-1 [&_.folder-path-control_input]:min-w-0 [&_.folder-path-control_input]:mt-0 w-[520px] max-w-[calc(100vw_-_32px)] max-h-[85dvh] pt-0 pr-0 pb-0 pl-0 overflow-y-auto [border:1px_solid_var(--border)] rounded-2xl bg-surface text-ink [box-shadow:0_24px_80px_var(--theme-shadow,_#40383025)] [&::backdrop]:[background:var(--theme-backdrop,_#372f2840)] [&::backdrop]:[backdrop-filter:blur(4px)] [&_header]:flex [&_header]:items-center [&_header]:justify-between [&_h2]:mt-[20px] [&_h2]:mr-0 [&_h2]:mb-[8px] [&_h2]:ml-0 [&_h2]:text-ink [&_h2]:text-[20px] [&_h2]:leading-7 [&_h2]:font-semibold [&_h2]:[overflow-wrap:anywhere] [&_label]:block [&_label]:mt-[18px] [&_label]:text-[12px] [&_label]:text-ink [&_input]:block [&_input]:w-full [&_input]:mt-[9px] [&_input]:pt-[11px] [&_input]:pr-[12px] [&_input]:pb-[11px] [&_input]:pl-[12px] [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[8px] [&_input]:bg-canvas [&_input]:text-ink [&_input]:text-[12px] [&_.field-hint]:mt-[9px] [&_.field-hint]:mr-0 [&_.field-hint]:mb-[22px] [&_.field-hint]:ml-0 [&_footer]:flex [&_footer]:justify-end [&_footer]:gap-[9px] [&_footer]:[border-top:1px_solid_var(--border)] [&_footer]:pt-[19px] update-dialog"
      }
      aria-labelledby="update-dialog-title"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={"project-dialog-content p-6"}>
        <header>
          <span
            className={
              "update-dialog-icon inline-flex pt-[10px] pr-[10px] pb-[10px] pl-[10px] bg-accent-soft text-accent rounded-[12px]"
            }
          >
            <Icon
              size={23}
              className={
                Icon === LoaderCircle ? "animate-grimoire-spin" : undefined
              }
            />
          </span>
          <button
            type="button"
            className={
              "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
            }
            aria-label={t("close")}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <h2 id="update-dialog-title" aria-live="polite">
          {title}
        </h2>
        <p
          className={
            "confirm-description max-h-[40dvh] overflow-y-auto text-[13px] text-text leading-[1.9] mt-[10px] mr-0 mb-[25px] ml-0 whitespace-pre-wrap [overflow-wrap:anywhere]"
          }
        >
          {description}
        </p>
        {failed && (
          <p
            className={
              "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
            }
            role="alert"
          >
            {t(
              state?.error === "not-published"
                ? "updateNotPublished"
                : "updateFailed",
            )}
          </p>
        )}
        <footer>
          <button
            ref={cancelRef}
            type="button"
            className={
              "project-cancel pt-[10px] pr-[16px] pb-[10px] pl-[16px] [border:1px_solid_var(--border)] rounded-[8px] bg-transparent text-[12px]"
            }
            autoFocus
            onClick={onClose}
          >
            {t(
              phase === "downloaded" || phase === "available"
                ? "updateLater"
                : "close",
            )}
          </button>
          {action && (
            <button
              type="button"
              className={
                "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] py-2 px-4 text-[12px] leading-5 rounded-lg"
              }
              onClick={() => onAction(action)}
            >
              {label}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
}

export function UpdateButton({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { state, command, showDownloaded } = useDesktopUpdates();
  const [hovered, setHovered] = useState(false);
  const [anchor, setAnchor] = useState({ left: 12, bottom: 60 });
  const tooltipId = useId();
  if (!window.grimoireDesktop?.updates) return null;
  if (!state || !state.availableVersion) return null;
  const busy =
    state?.phase === "checking" ||
    state?.phase === "downloading" ||
    state?.phase === "installing";
  const disabled =
    !state ||
    busy ||
    state.capability === "development" ||
    state.capability === "unsupported";
  const label =
    state?.phase === "downloading"
      ? `${Math.round(state.percent)}%`
      : t("updates");
  const title =
    state?.capability === "development"
      ? t("updatesDevelopment")
      : state?.phase === "downloading"
        ? t("updateDownloading").replace(
            "{percent}",
            String(Math.round(state.percent)),
          )
        : state?.phase === "up-to-date"
          ? t("updateCurrent")
          : state?.phase === "downloaded"
            ? t("updateReady")
            : t("downloadUpdate");
  const click = async () => {
    if (state?.phase === "downloaded") {
      showDownloaded();
      return;
    }
    const next =
      state?.phase === "available" ||
      (state?.phase === "error" && state.availableVersion)
        ? state
        : await command({ action: "check" });
    if (next?.availableVersion) await command({ action: "download" });
  };
  const openNotes = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    setAnchor({
      left: Math.max(12, Math.min(rect.right - 340, window.innerWidth - 352)),
      bottom: window.innerHeight - rect.top + 8,
    });
    setHovered(true);
  };
  return (
    <div
      className={"update-control relative shrink-0"}
      onMouseEnter={(event) => openNotes(event.currentTarget)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(event) => openNotes(event.currentTarget)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setHovered(false);
      }}
    >
      <button
        type="button"
        className={`${compact ? "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]" : "sidebar-update-button relative flex items-center gap-[5px] pt-[4px] pr-[7px] pb-[4px] pl-[7px] h-[26px] rounded-[7px] text-[12px] shrink-0 [&:hover]:bg-accent-soft [&:disabled]:opacity-[0.55] [&:disabled]:cursor-default [&_svg]:w-[14px] [&_svg]:h-[14px] [&.update-available:hover]:[background:var(--theme-update-hover,_#783f2d)] [&.update-available:disabled]:opacity-[0.8]"} update-available [color:var(--theme-on-accent,_#fff)] [background:var(--theme-update,_#8f4b34)] [box-shadow:0_1px_4px_var(--theme-shadow,_#8f4b341a)]`}
        aria-label={title}
        aria-describedby={hovered ? tooltipId : undefined}
        disabled={disabled}
        onClick={() => void click()}
      >
        {busy ? (
          <LoaderCircle size={17} className={"spin animate-grimoire-spin"} />
        ) : (
          <ArrowUpCircle size={17} />
        )}
        {!compact && <span>{label}</span>}
      </button>
      {hovered && (
        <div
          className={
            'update-release-popover fixed z-[90] bottom-[calc(100%_+_8px)] left-0 w-[min(340px,_calc(100vw_-_40px))] pt-[15px] pr-[15px] pb-[15px] pl-[15px] bg-surface text-text [border:1px_solid_var(--border)] rounded-[12px] [box-shadow:0_10px_32px_var(--theme-shadow,_#40383020)] text-left [&::after]:[content:""] [&::after]:absolute [&::after]:top-[100%] [&::after]:left-0 [&::after]:w-full [&::after]:h-[9px] [&_strong]:text-[13px] [&_strong]:text-ink'
          }
          id={tooltipId}
          role="tooltip"
          style={anchor}
        >
          <strong>
            {t("updateVersionAvailable").replace(
              "{version}",
              state.availableVersion || "",
            )}
          </strong>
          <div
            className={
              "update-release-notes mt-[10px] mr-0 mb-[10px] ml-0 max-h-[230px] overflow-y-auto text-[12px] leading-[1.65] whitespace-pre-wrap [overflow-wrap:anywhere]"
            }
          >
            {state.releaseNotes || t("updateNotesEmpty")}
          </div>
          <button
            className={
              "text-button inline-flex items-center justify-center gap-[6px] leading-[1.2] align-middle whitespace-nowrap bg-transparent text-ink text-[11px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0"
            }
            onClick={() => void command({ action: "releases" })}
          >
            {t("viewUpdateNotes")}
          </button>
        </div>
      )}
    </div>
  );
}

export function SettingsFooter({ onSettings }: { onSettings: () => void }) {
  const { t } = useI18n();
  return (
    <div
      className={
        "sidebar-footer mt-auto shrink-0 pt-[12px] settings-footer flex items-center gap-[3px] [&_.settings-button]:flex-1 [&_.settings-button]:min-w-0"
      }
    >
      <button
        type="button"
        className={
          "settings-button flex items-center gap-[9px] w-full pt-[12px] pr-[12px] pb-[12px] pl-[12px] bg-transparent text-[13px] [color:var(--theme-muted,_#837161)] rounded-[6px] [&_span]:ml-auto [&_span]:[color:var(--theme-muted,_#b5a79a)] [&_span]:text-[11px]"
        }
        onClick={onSettings}
      >
        <Settings2 size={17} />
        {t("settings")}
      </button>
      <UpdateButton />
    </div>
  );
}

export function AppVersion() {
  const { t } = useI18n();
  const { state } = useDesktopUpdates();
  return (
    <div className={"settings-version text-muted text-[12px] leading-[18px]"}>
      {t("currentVersion").replace(
        "{version}",
        state?.currentVersion || import.meta.env.VITE_APP_VERSION,
      )}
    </div>
  );
}
