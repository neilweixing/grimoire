import type { QueueActions } from "./use-queue-actions";
import {
  createContext,
  useContext,
  useId,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type PropsWithChildren,
  type SetStateAction,
} from "react";
import {
  ActionBarPrimitive,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useAui,
  type ToolCallMessagePartProps,
  type TextMessagePartProps,
  type PartState,
} from "@assistant-ui/react";
import { useActionBarCopy } from "@assistant-ui/core/react";
import { writeClipboardText } from "../desktop/clipboard";
import {
  userCopyText,
  assistantCopyText,
  skillMessagePresentation,
} from "./message-copy";
import { ChatMessages } from "./chat-messages";
import { Markdown } from "./markdown";
import {
  ArrowDown,
  Check,
  ChevronRight,
  Copy,
  FileText,
  Globe,
  Layers,
  ListTodo,
  Wrench,
  LoaderCircle,
  Square,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import { userInputSource } from "./pi-client";
import {
  splitAttachmentReferences,
  type ProviderSettings,
  type ThinkingLevel,
} from "@grimoire/core";
import { useI18n } from "../i18n/i18n";
import { MetricsBar } from "./metrics/metrics-bar";
import { ModelPicker } from "../providers/model-picker";
import {
  ExecutionControls,
  ApprovalRequests,
} from "../execution/execution-controls";
import { usePiMetrics } from "./metrics/pi-metrics";
import { TodoPanel } from "./todo/todo-panel";
import { useThreadTodos } from "./todo/use-thread-todos";
import { useWorkspaceGitBranch } from "../workspaces/git-branch";
import {
  ActivityTimingProvider,
  useActivityDuration,
  formatActivityDuration,
} from "./activity-timing";
import { useWorkspace } from "../workspaces/context";
import { workspaceApi } from "../workspaces/api";
import {
  formatTodoId,
  formatToolOutput,
  presentToolInput,
  toolActivityKind,
  summarizeToolActivity,
} from "./tool-presentation";
import {
  ComposerQueue,
  ComposerSendControls,
} from "./composer/composer-send-controls";
import { ComposerActions } from "./composer/composer-actions";
import { ComposerFiles } from "./composer/composer-attachments";
import { ComposerSkillsProvider } from "./composer/composer-skills";
import { ComposerSkillInput } from "./composer/composer-skill-input";
import { useChatHistory } from "./use-chat-history";
import { ConversationNavigation } from "./conversation-navigation";
import {
  splitAssistantActivity,
  groupAssistantActivity,
  type ActivityPhase,
} from "./assistant-activity";

export function GrimoireMark({ small = false }: { small?: boolean }) {
  return (
    <span
      className={`grimoire-mark shrink-0 inline-flex items-center justify-center text-accent w-[92px] h-[92px] [&.small]:w-[31px] [&.small]:h-[31px] ${small ? "small" : ""}`}
      aria-hidden="true"
    >
      <span
        className={
          "grimoire-glyph block w-full h-full [background:currentColor] [-webkit-mask:var(--grimoire-mark)_center_/_contain_no-repeat] [mask:var(--grimoire-mark)_center_/_contain_no-repeat]"
        }
      />
    </span>
  );
}

function Welcome() {
  const { t } = useI18n();
  const workspace = useWorkspace();
  return (
    <div
      className={
        "welcome w-full max-w-[740px] mt-auto mr-auto mb-auto ml-auto flex-1 flex flex-col items-center justify-center pt-[42px] pr-0 pb-[34px] pl-0 [animation:grimoire-appear_0.35s_ease] [&_h1]:text-[clamp(22px,_2.3vw,_30px)] [&_h1]:font-medium [&_h1]:text-ink [&_h1]:[letter-spacing:-1px] [&_h1]:mt-0 [&_h1]:mr-0 [&_h1]:mb-[17px] [&_h1]:ml-0 [&_h1]:leading-[1.3] [&_h1]:text-center [@media_(min-width:_1500px)]:max-w-[800px] [@media_(max-width:_759px)]:pt-[35px] [@media_(max-width:_759px)]:pb-[25px] [@media_(max-width:_759px)]:[&_h1]:text-[28px] [@media_(max-height:_800px)_and_(min-width:_760px)]:pt-[22px] [@media_(max-height:_800px)_and_(min-width:_760px)]:pr-0 [@media_(max-height:_800px)_and_(min-width:_760px)]:pb-[22px] [@media_(max-height:_800px)_and_(min-width:_760px)]:pl-0"
      }
    >
      <div
        className={
          "welcome-symbol relative mb-[30px] [&_.grimoire-mark]:w-[52px] [&_.grimoire-mark]:h-[52px] [&_.grimoire-mark]:bg-transparent [@media_(max-width:_759px)]:mb-[27px] [@media_(max-width:_759px)]:[&_.grimoire-mark]:w-[48px] [@media_(max-width:_759px)]:[&_.grimoire-mark]:h-[48px] [@media_(max-height:_800px)_and_(min-width:_760px)]:mb-[18px] [@media_(max-height:_800px)_and_(min-width:_760px)]:[&_.grimoire-mark]:w-[48px] [@media_(max-height:_800px)_and_(min-width:_760px)]:[&_.grimoire-mark]:h-[48px]"
        }
      >
        <GrimoireMark />
      </div>
      <h1>{t("welcomeQuestion").replace("{workspace}", workspace.name)}</h1>
    </div>
  );
}
function ToolActivity({
  phase,
  durationMs,
  children,
}: PropsWithChildren<{
  phase: ActivityPhase;
  durationMs?: number;
}>) {
  const { t, locale } = useI18n();
  const active = phase !== "settled";
  const [open, setOpen] = useState(false);
  const previousPhase = useRef(phase);
  useEffect(() => {
    if (previousPhase.current !== phase && phase === "settled") setOpen(false);
    previousPhase.current = phase;
  }, [phase]);
  const label =
    durationMs !== undefined
      ? t("activityElapsed").replace(
          "{duration}",
          formatActivityDuration(durationMs, locale),
        )
      : t("activityHistory");
  return (
    <details
      className={`tool-activity mt-0 mr-0 mb-[16px] ml-0 text-text text-[12px] leading-[20px] [&_>_summary]:flex [&_>_summary]:list-none [&_>_summary]:items-center [&_>_summary]:gap-[8px] [&_>_summary]:cursor-pointer [&_>_summary]:rounded-[7px] [&_>_summary]:min-h-[32px] [&_>_summary]:pt-[5px] [&_>_summary]:pr-[8px] [&_>_summary]:pb-[5px] [&_>_summary]:pl-[8px] [&_>_summary]:w-fit [&_>_summary]:max-w-full [&_>_summary]:ml-[-8px] [&_>_summary:hover]:bg-accent-soft [&_>_summary:focus-visible]:[outline:2px_solid_var(--accent)] [&_>_summary:focus-visible]:[outline-offset:2px] [&_>_summary::-webkit-details-marker]:hidden [&_>_summary_>_svg]:shrink-0 [&[data-active]_>_summary]:hidden [&[data-active]_.tool-activity-content]:mt-0 [&[data-active]_.tool-activity-content]:max-h-none [&[data-active]_.tool-activity-content]:overflow-visible [&[data-active]_.tool-activity-content]:pt-0 [&[data-active]_.tool-activity-content]:pr-0 [&[data-active]_.tool-activity-content]:pb-0 [&[data-active]_.tool-activity-content]:pl-0 `}
      data-active={phase !== "settled" ? "true" : undefined}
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
          className={
            "tool-activity-content mt-[8px] pt-0 pr-[4px] pb-0 pl-[12px] text-text max-h-[480px] overflow-auto overscroll-contain [&_.markdown]:text-[14px] [&_.markdown]:text-ink [&_.markdown]:mt-[8px] [&_.markdown]:mr-0 [&_.markdown]:mb-[8px] [&_.markdown]:ml-0"
          }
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
        action: t(
          running ? "todoToolCreatingBatch" : "todoToolCreateBatch",
        ).replace("{count}", String(args.tasks.length)),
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

type ToolDisclosures = Record<"group" | "tool", ReadonlySet<string>>;
const ToolDisclosureContext = createContext<{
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

const activityFlowClassName =
  "animate-tool-flow bg-[linear-gradient(100deg,var(--text)_46%,var(--activity-shimmer)_50%,var(--text)_54%)] bg-[length:200%_100%] bg-clip-text [-webkit-text-fill-color:transparent] motion-reduce:animate-none";

function toolIssue(
  status: ToolCallMessagePartProps["status"],
  isError?: boolean,
) {
  if (status.type === "incomplete" && status.reason === "cancelled")
    return "cancelled";
  if (isError || status.type === "incomplete") return "failed";
}

function ToolBatch({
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

function CurrentActivity({ phase }: { phase: ActivityPhase }) {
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

function MessageTime() {
  const { locale } = useI18n();
  const createdAt = useAuiState((state) => state.message.createdAt);
  if (!createdAt || !Number.isFinite(createdAt.getTime())) return null;
  return (
    <time
      dateTime={createdAt.toISOString()}
      title={new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "medium",
      }).format(createdAt)}
    >
      {new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(createdAt)}
    </time>
  );
}

function MessageCopyButton({
  text,
  disabled = false,
  user = false,
}: {
  text?: string;
  disabled?: boolean;
  user?: boolean;
}) {
  const { t } = useI18n();
  const {
    copy,
    isCopied,
    disabled: unavailable,
  } = useActionBarCopy({
    copyToClipboard: (value) => writeClipboardText(text ?? value),
  });
  const label = isCopied
    ? t("copied")
    : user
      ? t("copyUserMessage")
      : t("copy");
  return (
    <button
      type="button"
      className={
        "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
      }
      disabled={disabled || unavailable}
      aria-label={label}
      title={label}
      data-copied={isCopied ? "true" : undefined}
      onClick={copy}
    >
      {isCopied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

function useUserInputSource() {
  const { state } = usePiRuntimeExtras();
  const createdAt = useAuiState((state) => state.message.createdAt);
  const content = useAuiState((state) => state.message.content);
  const text = content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  return userInputSource(state.messages, createdAt?.getTime(), text);
}

export function UserMessage() {
  const messageId = useAuiState((state) => state.message.id);
  const messageContent = useAuiState((state) => state.message.content);
  const originalText = useUserInputSource()?.originalText;
  const copyText = userCopyText(
    messageContent
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n"),
    originalText,
  );
  return (
    <MessagePrimitive.Root
      className={
        "message mt-[34px] mr-0 mb-[27px] ml-0 [animation:grimoire-appear_0.2s_ease] [@media_(max-width:_759px)]:mt-[28px] user-message flex flex-col items-end"
      }
      data-turn-id={messageId}
    >
      <div
        className={
          "user-content max-w-[82%] pt-[9px] pr-[16px] pb-[9px] pl-[16px] rounded-[18px] [background:var(--theme-bubble,_#f1eae2)] text-ink text-[length:var(--font-size-conversation)] leading-[var(--line-height-conversation)] whitespace-pre-wrap [overflow-wrap:anywhere] [&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p_+_p]:mt-[0.5em] [@media_(max-width:_759px)]:max-w-[90%] [@media_(max-width:_759px)]:pt-[10px] [@media_(max-width:_759px)]:pr-[14px] [@media_(max-width:_759px)]:pb-[10px] [@media_(max-width:_759px)]:pl-[14px] [@media_(max-width:_759px)]:ml-0"
        }
      >
        <MessagePrimitive.Parts components={{ Text: UserText }} />
      </div>
      <ActionBarPrimitive.Root
        className={
          "message-actions flex items-center gap-[8px] text-text text-[12px] leading-[18px] [&_.icon-button]:w-[26px] [&_.icon-button]:h-[26px] [&_.icon-button]:[color:var(--theme-muted,_#aea092)] [&_time]:tabular-nums user-message-actions mt-[4px]"
        }
      >
        <MessageTime />
        <MessageCopyButton user text={copyText} disabled={!copyText} />
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}

function UserText({ text }: TextMessagePartProps) {
  const { t } = useI18n();
  const source = useUserInputSource();
  const [expanded, setExpanded] = useState(false);
  const instructionsId = useId();
  const skill = skillMessagePresentation(
    source?.expandedText ?? text,
    source?.originalText,
  );
  const attachmentView = splitAttachmentReferences(skill?.query ?? text);
  text = attachmentView.text;
  const files =
    attachmentView.files.length > 0 ? (
      <div
        className={
          "sent-files flex flex-wrap gap-[8px] mb-[8px] whitespace-normal"
        }
      >
        {attachmentView.files.map((file) => (
          <span
            className={
              "sent-file inline-flex items-center gap-[6px] max-w-full [overflow-wrap:anywhere] pt-[6px] pr-[8px] pb-[6px] pl-[8px] [border:1px_solid_var(--border)] rounded-[8px] bg-surface text-[13px] leading-[20px] [&_svg]:shrink-0"
            }
            key={file.id}
          >
            <FileText size={16} />
            {file.name}
          </span>
        ))}
      </div>
    ) : null;
  if (!skill)
    return (
      <>
        {files}
        <span>{text}</span>
      </>
    );
  return (
    <>
      {files}
      <span>
        {skill.instructions ? (
          <button
            type="button"
            aria-label={`${t("readSkill")} · ${skill.name}`}
            aria-expanded={expanded}
            aria-controls={expanded ? instructionsId : undefined}
            onClick={() => setExpanded((value) => !value)}
            className="skill-invocation inline-flex max-w-full items-center gap-[4px] bg-transparent p-0 text-accent align-baseline [font:inherit] hover:underline [text-underline-offset:3px] focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent"
          >
            <Layers size={14} className="shrink-0 self-center" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {skill.name}
            </span>
          </button>
        ) : (
          <span className="inline-flex max-w-full items-center gap-[4px] text-accent align-baseline">
            <Layers size={14} className="shrink-0 self-center" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {skill.name}
            </span>
          </span>
        )}
        {text ? " " : ""}
        <span>{text}</span>
      </span>
      {expanded && skill.instructions && (
        <pre
          id={instructionsId}
          className="mt-[8px] mb-0 max-h-[240px] overflow-y-auto whitespace-pre-wrap text-[length:var(--font-size-code)] leading-[20px] text-text"
        >
          {skill.instructions}
        </pre>
      )}
    </>
  );
}

export function AssistantMessage() {
  const { t } = useI18n();
  const durationMs = useActivityDuration();
  const [disclosures, setDisclosures] = useState<ToolDisclosures>(() => ({
    group: new Set(),
    tool: new Set(),
  }));
  const status = useAuiState((state) => state.message.status);
  const parts = useAuiState((state) => state.message.parts);
  const isLast = useAuiState((state) => state.message.isLast);
  const running = useAuiState(
    (state) => state.message.isLast && state.thread.isRunning,
  );
  const cancelled =
    status?.type === "incomplete" && status.reason === "cancelled";
  const view = splitAssistantActivity(parts, status);
  const copyText = assistantCopyText(parts, status);
  const groups = groupAssistantActivity(parts, view.activity);
  const dataOnly = useAuiState(
    (state) =>
      state.message.content.length > 0 &&
      state.message.content.every((part) => part.type === "data"),
  );
  if (dataOnly || (cancelled && !isLast && !groups.length && !view.hasAnswer))
    return null;
  return (
    <MessagePrimitive.Root
      className={
        "message mt-[34px] mr-0 mb-[27px] ml-0 [animation:grimoire-appear_0.2s_ease] [@media_(max-width:_759px)]:mt-[28px] assistant-message"
      }
    >
      <ToolDisclosureContext.Provider
        value={{ state: disclosures, setState: setDisclosures }}
      >
        <div
          className={
            "assistant-content min-w-0 [@media_(max-width:_759px)]:ml-0"
          }
        >
          {status?.type === "running" && !view.hasAnswer && !view.toolCount && (
            <div
              className="initial-reply-status flex min-h-8 items-center text-[13px] font-normal leading-5 text-text"
              role="status"
            >
              <span className={activityFlowClassName}>
                {t("activityThinking")}
              </span>
            </div>
          )}
          {groups.length > 0 && (
            <ToolActivity phase={view.phase} durationMs={durationMs}>
              {groups.map((group) =>
                group.type === "text" ? (
                  <MessagePrimitive.PartByIndex
                    key={group.index}
                    index={group.index}
                    components={assistantParts}
                  />
                ) : (
                  <ToolBatch
                    key={group.indices[0]}
                    indices={group.indices}
                    parts={parts}
                    current={group.indices.some((index) =>
                      view.currentTools.includes(index),
                    )}
                    waiting={
                      view.phase === "waiting" &&
                      group.indices.some((index) =>
                        view.currentTools.includes(index),
                      )
                    }
                    active={
                      view.phase !== "settled" &&
                      view.phase !== "waiting" &&
                      !view.currentTools.length &&
                      group.indices.at(-1) === view.shimmerTool
                    }
                  />
                ),
              )}
            </ToolActivity>
          )}
          <div
            className={
              'assistant-answer [&_.markdown[data-status=running]_>_p:last-child::after]:[content:""] [&_.markdown[data-status=running]_>_p:last-child::after]:inline-block [&_.markdown[data-status=running]_>_p:last-child::after]:w-[6px] [&_.markdown[data-status=running]_>_p:last-child::after]:h-[6px] [&_.markdown[data-status=running]_>_p:last-child::after]:ml-[6px] [&_.markdown[data-status=running]_>_p:last-child::after]:align-middle [&_.markdown[data-status=running]_>_p:last-child::after]:rounded-[50%] [&_.markdown[data-status=running]_>_p:last-child::after]:bg-accent'
            }
            aria-busy={view.phase === "answering"}
          >
            {view.answer.map((index) => (
              <MessagePrimitive.PartByIndex
                key={index}
                index={index}
                components={assistantParts}
              />
            ))}
          </div>
          {!view.currentTools.length && <CurrentActivity phase={view.phase} />}
          {status?.type === "incomplete" && status.reason === "length" && (
            <p className="mt-2 text-xs text-muted" role="status">
              {t("outputLimitReached")}
            </p>
          )}
          {status?.type === "incomplete" &&
            status.reason === "error" &&
            (running ? (
              <p className="mt-2 text-xs text-muted" role="status">
                {t("activityContinuing")}
              </p>
            ) : (
              <div
                className={
                  !isLast
                    ? "mt-2 text-xs text-muted"
                    : "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
                }
                role={isLast ? "alert" : undefined}
              >
                {isLast && <TriangleAlert size={15} />}
                {typeof status.error === "string"
                  ? status.error
                  : t("requestFailed")}
              </div>
            ))}
          {cancelled && isLast && !groups.length && (
            <p
              className={
                "stopped flex items-center gap-[7px] [color:var(--theme-muted,_#a79789)] text-[11px]"
              }
            >
              <Square size={11} />
              {t("stopped")}
            </p>
          )}
          {view.hasAnswer && (
            <ActionBarPrimitive.Root
              hideWhenRunning
              className={
                "message-actions flex items-center gap-[8px] mt-[8px] text-text text-[12px] leading-[18px] [&_.icon-button]:w-[26px] [&_.icon-button]:h-[26px] [&_.icon-button]:[color:var(--theme-muted,_#aea092)] [&_time]:tabular-nums"
              }
            >
              <MessageCopyButton text={copyText} disabled={!copyText} />
              {status?.type === "complete" && <MessageTime />}
            </ActionBarPrimitive.Root>
          )}
        </div>
      </ToolDisclosureContext.Provider>
    </MessagePrimitive.Root>
  );
}

export function ChatThread({
  onOpenLink,
  queueActions,
  isDemo,
  settings,
  onSelectModel,
  modelPending,
  ensureThread,
}: {
  isDemo: boolean;
  settings: ProviderSettings;
  onSelectModel: (providerId: string, model: string) => Promise<void>;
  modelPending: boolean;
  ensureThread: () => Promise<string>;
  onOpenLink: (url: string) => void;
  queueActions: QueueActions;
}) {
  const { t } = useI18n();
  const workspace = useWorkspace();
  const aui = useAui();
  const viewport = useRef<HTMLDivElement>(null);
  const extras = usePiRuntimeExtras();
  const messages = useAuiState((state) => state.thread.messages);
  const history = useChatHistory(viewport, extras.state.threadId, messages);
  const metrics = usePiMetrics();
  const todos = useThreadTodos();
  const branch = useWorkspaceGitBranch();
  const config = extras.metadata.config;
  const providerId = config?.provider ?? settings.activeProviderId;
  const modelId =
    config?.modelId ??
    settings.activeModel ??
    settings.providers.find((provider) => provider.id === providerId)?.model ??
    "grimoire-demo";
  const [capabilities, setCapabilities] = useState<{
    key: string;
    levels: ThinkingLevel[];
  }>();
  const modelKey = `${providerId}/${modelId}`;
  useEffect(() => {
    const controller = new AbortController();
    void workspaceApi<{ levels: ThinkingLevel[] }>(
      workspace.id,
      `/pi/thinking-levels?${new URLSearchParams({ provider: providerId, modelId })}`,
      { signal: controller.signal },
    )
      .then((value) => {
        if (!controller.signal.aborted)
          setCapabilities({ key: modelKey, levels: value.levels });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [workspace.id, providerId, modelId, settings.providers]);
  const currentSettings = config?.provider
    ? {
        ...settings,
        activeProviderId: config.provider,
        activeModel: config.modelId,
        thinkingLevels:
          capabilities?.key === modelKey
            ? capabilities.levels
            : ([] as ThinkingLevel[]),
      }
    : {
        ...settings,
        thinkingLevels:
          capabilities?.key === modelKey
            ? capabilities.levels
            : ([] as ThinkingLevel[]),
      };
  const currentThinking = config?.thinkingLevel as ThinkingLevel | undefined;

  const needsProvider =
    providerId === "demo" ||
    !settings.providers.some((provider) => provider.id === providerId);
  const unavailable = extras.readiness && extras.readiness.state !== "ready";
  const sendDisabled = modelPending || Boolean(unavailable) || needsProvider;
  return (
    <ThreadPrimitive.Root
      className={
        "thread [container-name:chat-pane] [container-type:inline-size] min-w-0 flex flex-1 min-h-0 flex-col relative"
      }
    >
      <div
        className={
          "thread-body flex flex-1 min-h-0 min-w-0 relative [&:has(.conversation-navigation)_.thread-viewport]:pr-[48px] [@container_chat-pane_(max-width:_520px)]:[&:has(.conversation-navigation)_.thread-viewport]:pr-[36px]"
        }
      >
        <ThreadPrimitive.Viewport
          className={
            "thread-viewport flex flex-1 min-h-0 overflow-y-auto flex-col pt-0 pr-[28px] pb-0 pl-[28px] [@media_(max-width:_759px)]:pt-0 [@media_(max-width:_759px)]:pr-[20px] [@media_(max-width:_759px)]:pb-0 [@media_(max-width:_759px)]:pl-[20px] [@container_chat-pane_(max-width:_520px)]:[padding-inline:16px]"
          }
          ref={viewport}
        >
          <ThreadPrimitive.Empty>
            <Welcome />
          </ThreadPrimitive.Empty>
          <ChatMessages
            key={extras.state.threadId}
            onOpenLink={onOpenLink}
            className={
              "messages w-full max-w-[740px] mt-0 mr-auto mb-0 ml-auto [@media_(min-width:_1500px)]:max-w-[800px]"
            }
          >
            <ActivityTimingProvider messages={extras.state.messages}>
              {history.start > 0 && (
                <button
                  type="button"
                  className="mx-auto mb-4 block rounded-lg px-3 py-2 text-[13px] text-muted hover:bg-nav-hover focus-visible:bg-nav-hover"
                  onClick={history.loadEarlier}
                >
                  {t("earlierTurns")}
                </button>
              )}
              {messages.slice(history.start).map((message, offset) => (
                <ThreadPrimitive.MessageByIndex
                  key={message.id}
                  index={history.start + offset}
                  components={{ UserMessage, AssistantMessage }}
                />
              ))}
            </ActivityTimingProvider>
          </ChatMessages>
          <ThreadPrimitive.ViewportFooter
            className={
              "viewport-footer sticky bottom-[12px] flex justify-center mt-auto"
            }
          >
            <ThreadPrimitive.ScrollToBottom
              className={
                "scroll-bottom bg-surface [border:1px_solid_var(--theme-border,_#ebe2d9)] rounded-[50%] [box-shadow:0_2px_8px_var(--theme-shadow,_#38302908)] [&:disabled]:[visibility:hidden] icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]"
              }
              aria-label={t("scrollBottom")}
            >
              <ArrowDown size={17} />
            </ThreadPrimitive.ScrollToBottom>
          </ThreadPrimitive.ViewportFooter>
        </ThreadPrimitive.Viewport>
        <ConversationNavigation viewport={viewport} reveal={history.reveal} />
      </div>
      <div
        className={
          "composer-wrap w-full max-w-[796px] pt-[10px] pr-[28px] pb-[15px] pl-[28px] [align-self:center] shrink-0 [@media_(min-width:_1500px)]:max-w-[856px] [@media_(max-width:_759px)]:pt-[8px] [@media_(max-width:_759px)]:pr-[17px] [@media_(max-width:_759px)]:pb-[13px] [@media_(max-width:_759px)]:pl-[17px] [@container_chat-pane_(max-width:_520px)]:[padding-inline:16px]"
        }
      >
        <ApprovalRequests />
        <TodoPanel {...todos} />
        {unavailable && (
          <p
            className={
              "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0"
            }
            role="alert"
          >
            {t("readinessUnavailable")}
          </p>
        )}
        <ComposerSkillsProvider>
          <ComposerPrimitive.TriggerPopoverRoot>
            <ComposerPrimitive.Root
              className={
                "composer bg-surface [border:1px_solid_var(--border)] [box-shadow:0_4px_25px_var(--theme-shadow,_#50453b06)] rounded-[24px] pt-[15px] pr-[16px] pb-[11px] pl-[16px] [transition:border_0.2s] [&:focus-within]:border-accent-border [&:focus-within]:[box-shadow:0_4px_25px_var(--theme-shadow,_#50453b0b)] [@media_(max-width:_759px)]:pt-[13px] [@media_(max-width:_759px)]:pr-[13px] [@media_(max-width:_759px)]:pb-[13px] [@media_(max-width:_759px)]:pl-[13px]"
              }
              onSubmit={(event) => {
                event.preventDefault();
                if (!sendDisabled && aui.composer.getState().canSend)
                  aui.composer.send({ steer: false });
              }}
            >
              <ComposerQueue
                key={extras.metadata.id}
                actions={queueActions}
                controls={extras}
                disabled={sendDisabled}
              />
              <ComposerFiles />
              <ComposerSkillInput
                disabled={needsProvider}
                placeholder={t(needsProvider ? "selectModel" : "placeholder")}
              />
              <div
                className={
                  "composer-bottom flex items-center justify-between mt-[13px] gap-[9px] [@container_chat-pane_(max-width:_520px)]:gap-[8px]"
                }
              >
                <div
                  className={
                    "composer-left flex items-center gap-[12px] shrink-0 [@media_(max-width:_759px)]:gap-[7px] [@container_chat-pane_(max-width:_520px)]:gap-[8px]"
                  }
                >
                  <ComposerActions />
                  <ExecutionControls ensureThread={ensureThread} />
                </div>
                <div
                  className={
                    "composer-controls flex-1 min-w-0 flex items-center justify-end gap-[10px] [@media_(max-width:_759px)]:gap-[6px] [@container_chat-pane_(max-width:_520px)]:gap-[6px]"
                  }
                >
                  <ModelPicker
                    settings={currentSettings}
                    thinkingLevel={currentThinking ?? "off"}
                    onThinkingLevelChange={async (level) => {
                      if (level === "max" || extras.status === "running") {
                        const id = await ensureThread();
                        await workspaceApi(
                          workspace.id,
                          `/pi/threads/${id}/thinking`,
                          { method: "POST", body: JSON.stringify({ level }) },
                        );
                        // Native thinking events preserve the streaming message.
                        if (extras.status !== "running") await extras.refresh();
                      } else await extras.setThinkingLevel(level);
                    }}
                    onSelectModel={async (provider, modelId) => {
                      await extras.setModel({ provider, modelId });
                      await onSelectModel(provider, modelId);
                    }}
                    pending={modelPending}
                  />
                  <ComposerSendControls disabled={sendDisabled} />
                </div>
              </div>
            </ComposerPrimitive.Root>
          </ComposerPrimitive.TriggerPopoverRoot>
        </ComposerSkillsProvider>
        <MetricsBar metrics={metrics} branch={branch} />
      </div>
    </ThreadPrimitive.Root>
  );
}
