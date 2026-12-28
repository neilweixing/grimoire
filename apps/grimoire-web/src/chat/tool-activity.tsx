import {
  createContext,
  useContext,
  useState,
  type Dispatch,
  type PropsWithChildren,
  type SetStateAction,
} from "react";
import {
  MessagePrimitive,
  type ToolCallMessagePartProps,
  type PartState,
} from "@assistant-ui/react";
import {
  Check,
  ChevronRight,
  FileText,
  Globe,
  ListTodo,
  LoaderCircle,
  Square,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/i18n";
import { formatActivityDuration } from "./activity-timing";
import type { ActivityPhase } from "./assistant-activity";
import { Markdown } from "./markdown";
import {
  formatTodoId,
  formatToolOutput,
  presentToolInput,
  toolActivityKind,
  summarizeToolActivity,
} from "./tool-presentation";

export function ToolActivity({
  phase,
  keepOpen = false,
  stopped = false,
  defaultOpen = false,
  durationMs,
  children,
}: PropsWithChildren<{
  phase: ActivityPhase;
  keepOpen?: boolean;
  stopped?: boolean;
  defaultOpen?: boolean;
  durationMs?: number;
}>) {
  const { t, locale } = useI18n();
  const active = phase !== "settled" || keepOpen;
  const [open, setOpen] = useState(defaultOpen);
  const [prevActive, setPrevActive] = useState(active);
  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen);
  if (active !== prevActive || defaultOpen !== prevDefaultOpen) {
    setPrevActive(active);
    setPrevDefaultOpen(defaultOpen);
    if (prevActive && !active) {
      setOpen(defaultOpen);
    } else if (prevDefaultOpen && !defaultOpen && !active) {
      setOpen(false);
    }
  }
  const label =
    durationMs !== undefined
      ? t(stopped ? "activityStoppedElapsed" : "activityElapsed").replace(
          "{duration}",
          formatActivityDuration(durationMs, locale),
        )
      : t(stopped ? "activityStoppedHistory" : "activityHistory");
  const flat = active || defaultOpen;
  return (
    <details
      className="tool-activity mt-0 mr-0 mb-[16px] ml-0 text-text text-[12px] leading-[20px] [&_>_summary]:flex [&_>_summary]:list-none [&_>_summary]:items-center [&_>_summary]:gap-[8px] [&_>_summary]:cursor-pointer [&_>_summary]:rounded-[7px] [&_>_summary]:min-h-[32px] [&_>_summary]:pt-[5px] [&_>_summary]:pr-[8px] [&_>_summary]:pb-[5px] [&_>_summary]:pl-[8px] [&_>_summary]:w-fit [&_>_summary]:max-w-full [&_>_summary]:ml-[-8px] [&_>_summary:hover]:bg-accent-soft [&_>_summary:focus-visible]:[outline:2px_solid_var(--accent)] [&_>_summary:focus-visible]:[outline-offset:2px] [&_>_summary::-webkit-details-marker]:hidden [&_>_summary_>_svg]:shrink-0 [&[data-active]_>_summary]:hidden"
      data-active={active ? "true" : undefined}
      data-paused={!active && defaultOpen ? "true" : undefined}
      open={active || open}
      onToggle={(event) => {
        if (!active) setOpen(event.currentTarget.open);
      }}
    >
      <summary
        hidden={active}
        aria-hidden={active || undefined}
        aria-label={active ? undefined : label}
        tabIndex={active ? -1 : undefined}
      >
        <span className={"activity-label min-w-0"} role="status">
          {!active && label}
        </span>
        <ChevronRight
          size={14}
          className={
            "activity-chevron shrink-0 [transition:transform_150ms_ease] [details[open]_>_summary_>_&]:[transform:rotate(90deg)]"
          }
        />
      </summary>
      {(active || open) && (
        <div
          className={`tool-activity-content text-text [&_.markdown]:text-[14px] [&_.markdown]:text-ink [&_.markdown]:mt-[8px] [&_.markdown]:mr-0 [&_.markdown]:mb-[8px] [&_.markdown]:ml-0 ${
            flat
              ? "mt-0 max-h-none overflow-visible p-0"
              : "mt-[8px] pt-0 pr-[4px] pb-0 pl-[12px] max-h-[480px] overflow-auto overscroll-contain"
          }`}
        >
          {children}
        </div>
      )}
    </details>
  );
}

function todoActionPresentation(
  args: Record<string, unknown>,
  running: boolean,
  t: ReturnType<typeof useI18n>["t"],
): { action: string; target?: string } {
  const op = typeof args.action === "string" ? args.action : "list";
  if (op === "create") {
    if (Array.isArray(args.tasks)) {
      return {
        action: t(running ? "todoToolCreatingBatch" : "todoToolCreateBatch", {
          count: args.tasks.length,
        }),
      };
    }
    return {
      action: t(running ? "todoToolCreating" : "todoToolCreate"),
      ...(typeof args.subject === "string" && args.subject.trim()
        ? { target: args.subject.trim() }
        : {}),
    };
  }
  const idTarget = formatTodoId(args.id);
  if (op === "update") {
    if (args.status === "completed")
      return {
        action: t(running ? "todoToolCompleting" : "todoToolComplete"),
        ...(idTarget ? { target: idTarget } : {}),
      };
    if (args.status === "in_progress")
      return {
        action: t(running ? "todoToolStarting" : "todoToolStart"),
        ...(typeof args.activeForm === "string" && args.activeForm.trim()
          ? { target: args.activeForm.trim() }
          : idTarget
            ? { target: idTarget }
            : {}),
      };
    return {
      action: t(running ? "todoToolUpdating" : "todoToolUpdate"),
      ...(idTarget ? { target: idTarget } : {}),
    };
  }
  if (op === "delete")
    return {
      action: t(running ? "todoToolDeleting" : "todoToolDelete"),
      ...(idTarget ? { target: idTarget } : {}),
    };
  if (op === "clear")
    return { action: t(running ? "todoToolClearing" : "todoToolClear") };
  if (op === "get")
    return {
      action: t(running ? "todoToolGetting" : "todoToolGet"),
      ...(idTarget ? { target: idTarget } : {}),
    };
  return { action: t(running ? "todoToolListing" : "todoToolList") };
}

function toolLabel(
  toolName: string,
  args: Record<string, unknown>,
  t: ReturnType<typeof useI18n>["t"],
) {
  const skill =
    toolName === "read" && typeof args.path === "string"
      ? args.path.match(/(?:^|\/)([^/]+)\/SKILL\.md$/i)
      : null;
  if (skill) return `${t("readSkill")} · ${skill[1]}`;
  if (toolName === "inspect_dataset") return t("inspectTool");
  if (toolName === "ask_user") return t("askUser");
  if (toolName === "todo") {
    const todo = todoActionPresentation(args, false, t);
    return todo.target ? `${todo.action} · ${todo.target}` : todo.action;
  }
  return presentToolInput(toolName, args).summary;
}

const activityActionLabels = {
  command: "activityShell",
  read: "activityRead",
  edit: "activityEdit",
  browser: "activityBrowse",
  tool: "activityTool",
  skill: "activitySkill",
} as const;

const activityDoneLabels = {
  command: "activityShellDone",
  read: "activityReadDone",
  edit: "activityEditDone",
  browser: "activityBrowseDone",
  tool: "activityToolDone",
  skill: "activitySkillDone",
} as const;

export type ToolDisclosures = Record<"group" | "tool", ReadonlySet<string>>;
export const ToolDisclosureContext = createContext<{
  state: ToolDisclosures;
  setState: Dispatch<SetStateAction<ToolDisclosures>>;
} | null>(null);

function useToolDisclosure(
  kind: keyof ToolDisclosures,
  ids: readonly string[],
) {
  const context = useContext(ToolDisclosureContext);
  if (!context)
    throw new Error("Tool disclosures require an assistant message");
  return [
    ids.some((id) => context.state[kind].has(id)),
    (open: boolean) =>
      context.setState((previous) => {
        if (ids.every((id) => previous[kind].has(id) === open)) return previous;
        const next = new Set(previous[kind]);
        for (const id of ids) {
          if (open) next.add(id);
          else next.delete(id);
        }
        return { ...previous, [kind]: next };
      }),
  ] as const;
}

export const activityFlowClassName =
  "animate-tool-flow bg-[linear-gradient(100deg,var(--text)_46%,var(--activity-shimmer)_50%,var(--text)_54%)] bg-[length:200%_100%] bg-clip-text [-webkit-text-fill-color:transparent] motion-reduce:animate-none";

function toolIssue(
  status: ToolCallMessagePartProps["status"],
  isError?: boolean,
) {
  if (status.type === "incomplete" && status.reason === "cancelled")
    return "cancelled";
  if (isError || status.type === "incomplete") return "failed";
}

export function ToolBatch({
  indices,
  parts,
  current = false,
  waiting = false,
  active = false,
}: {
  indices: readonly number[];
  parts: readonly PartState[];
  current?: boolean;
  waiting?: boolean;
  active?: boolean;
}) {
  const { t } = useI18n();
  const tools = indices.flatMap((index) => {
    const part = parts[index]!;
    return part.type === "tool-call" ? [part] : [];
  });
  // A call can move between the current row and a merged history group.
  const [open, setOpen] = useToolDisclosure(
    "group",
    tools.map((tool) => tool.toolCallId),
  );
  const pendingTools = tools.filter((tool) =>
    waiting
      ? tool.status.type === "requires-action"
      : tool.status.type === "running",
  );
  const latest = pendingTools.at(-1) ?? tools.at(-1)!;
  const kind = toolActivityKind(latest.toolName);
  const Icon =
    latest.toolName === "todo"
      ? ListTodo
      : kind === "command"
        ? Terminal
        : kind === "browser"
          ? Globe
          : kind === "tool"
            ? Wrench
            : FileText;
  const description = summarizeToolActivity(latest.toolName, latest.args);
  const issue = toolIssue(latest.status, latest.isError);
  const running = latest.status.type === "running";
  const todoAction =
    latest.toolName === "todo"
      ? todoActionPresentation(latest.args, running, t)
      : undefined;
  const action = waiting
    ? t(latest.toolName === "ask_user" ? "waitingForAnswer" : "toolWaiting")
    : issue
      ? t(issue === "cancelled" ? "toolCancelled" : "toolFailed")
      : latest.toolName === "ask_user"
        ? t(running ? "askUser" : "askUserDone")
        : todoAction
          ? todoAction.action
          : t(
              (running ? activityActionLabels : activityDoneLabels)[
                description.kind
              ],
            );
  const targetText = todoAction ? todoAction.target : description.target;
  const label = `${action}${targetText ? ` · ${targetText}` : ""}`;
  return (
    <details
      className={`tool-batch my-1 min-w-0 text-[13px] font-normal leading-5 text-text ${current ? "activity-current mt-3" : ""} `}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex min-h-8 w-full max-w-[440px] cursor-pointer list-none items-center gap-2 rounded-lg py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden [&>svg]:shrink-0">
        {waiting || issue === "cancelled" ? (
          <Square size={14} />
        ) : (
          <Icon size={14} />
        )}
        <span
          role={current ? "status" : undefined}
          className={`min-w-0 truncate ${(current || active) && !waiting && !issue ? activityFlowClassName : ""}`}
        >
          {label}
        </span>
        {current && pendingTools.length > 1 && (
          <span className="shrink-0 text-muted">
            {t("activityConcurrent").replace(
              "{count}",
              String(pendingTools.length),
            )}
          </span>
        )}
        <ChevronRight
          size={13}
          className={
            "activity-chevron shrink-0 [transition:transform_150ms_ease] [details[open]_>_summary_>_&]:[transform:rotate(90deg)]"
          }
        />
      </summary>
      {open && (
        <div className="tool-batch-content ml-1 border-l border-border pl-3">
          {indices.map((index) => (
            <MessagePrimitive.PartByIndex
              key={index}
              index={index}
              components={assistantParts}
            />
          ))}
        </div>
      )}
    </details>
  );
}

export function CurrentActivity({ phase }: { phase: ActivityPhase }) {
  const { t } = useI18n();
  if (phase !== "waiting") return null;
  return (
    <div
      className="activity-current mt-3 flex min-h-8 items-center gap-2 text-xs text-text"
      role="status"
    >
      <Square size={14} />
      <span>{t("toolWaiting")}</span>
    </div>
  );
}

const assistantParts = {
  Text: Markdown,
  tools: { Fallback: ToolCall },
};

export function ToolCall({
  toolCallId,
  toolName,
  args,
  result,
  isError,
  status,
}: ToolCallMessagePartProps) {
  const { t } = useI18n();
  const [open, setOpen] = useToolDisclosure("tool", [toolCallId]);
  const pending = status.type === "running";
  const issue = toolIssue(status, isError);
  const waiting = status.type === "requires-action";
  const presentation = presentToolInput(toolName, args);
  const label = toolLabel(toolName, args, t);
  const stateLabel = pending
    ? t("toolRunning")
    : issue
      ? t(issue === "cancelled" ? "toolCancelled" : "toolFailed")
      : waiting
        ? t(toolName === "ask_user" ? "waitingForAnswer" : "toolWaiting")
        : t("toolSuccess");
  const StateIcon = pending
    ? LoaderCircle
    : issue === "failed"
      ? X
      : waiting || issue === "cancelled"
        ? Square
        : Check;

  return (
    <details
      className={`tool-call [&_>_summary]:flex [&_>_summary]:list-none [&_>_summary]:items-center [&_>_summary]:gap-[8px] [&_>_summary]:cursor-pointer [&_>_summary]:rounded-[7px] [&_>_summary]:min-h-[32px] [&_>_summary]:pt-[5px] [&_>_summary]:pr-[8px] [&_>_summary]:pb-[5px] [&_>_summary]:pl-[8px] [&_>_summary:hover]:bg-accent-soft [&_>_summary:focus-visible]:[outline:2px_solid_var(--accent)] [&_>_summary:focus-visible]:[outline-offset:2px] [&_>_summary::-webkit-details-marker]:hidden [&_>_summary_>_svg]:shrink-0 mt-[2px] mr-0 mb-[2px] ml-0 min-w-0 text-[13px] [&_>_summary_>_span:first-of-type]:overflow-hidden [&_>_summary_>_span:first-of-type]:text-ellipsis [&_>_summary_>_span:first-of-type]:whitespace-nowrap [&_>_summary_>_span:first-of-type]:min-w-0 `}
      data-state={
        issue ?? (waiting ? "waiting" : pending ? "running" : "success")
      }
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {presentation.shell ? (
          <Terminal size={15} />
        ) : (
          <StateIcon
            size={15}
            className={pending ? "spin animate-grimoire-spin" : undefined}
          />
        )}
        <span
          className={
            presentation.shell ? "tool-command-summary font-mono" : undefined
          }
        >
          {label}
        </span>
        <ChevronRight
          size={13}
          className={
            "activity-chevron shrink-0 [transition:transform_150ms_ease] [details[open]_>_summary_>_&]:[transform:rotate(90deg)]"
          }
        />
      </summary>
      {open && (
        <div
          className={
            "tool-detail bg-surface [border:1px_solid_var(--border)] rounded-[12px] mt-[6px] mr-0 mb-[12px] ml-0 overflow-hidden"
          }
        >
          <div
            className={
              "tool-detail-header pt-[12px] pr-[16px] pb-0 pl-[16px] text-[12px] leading-[18px] text-text"
            }
          >
            {presentation.shell ? "Shell" : toolName}
          </div>
          <div
            className={
              "tool-io max-h-[320px] overflow-auto overscroll-contain pt-[12px] pr-[16px] pb-[12px] pl-[16px] [&_pre]:mt-0 [&_pre]:mr-0 [&_pre]:mb-0 [&_pre]:ml-0 [&_pre]:font-mono [&_pre]:text-[length:var(--font-size-code)] [&_pre]:text-ink [&_pre]:leading-[20px] [&_pre]:whitespace-pre [&_pre]:[overflow-wrap:normal] [&_pre_+_pre]:mt-[16px]"
            }
          >
            <pre className="tool-input">{presentation.input}</pre>
            {result !== undefined && (
              <pre className="tool-output">
                {formatToolOutput(result) || t("toolNoOutput")}
              </pre>
            )}
          </div>
          <div
            className="tool-detail-status flex items-center justify-end gap-[6px] pt-[8px] pr-[16px] pb-[12px] pl-[16px] text-[12px] leading-[18px] [&_svg]:shrink-0 text-muted"
            role="status"
          >
            <StateIcon
              size={14}
              className={pending ? "spin animate-grimoire-spin" : undefined}
            />
            <span>{stateLabel}</span>
          </div>
        </div>
      )}
    </details>
  );
}
