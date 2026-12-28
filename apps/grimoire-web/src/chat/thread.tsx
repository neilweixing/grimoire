import type { ChatNoticeState, DraftSelection } from "./use-chat";
import type { QueueActions } from "./use-queue-actions";
import { ChatNotice } from "./chat-notice";
import { formatChatError } from "./chat-error";
import {
  createContext,
  useContext,
  useId,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActionBarPrimitive,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useAui,
  type TextMessagePartProps,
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
import { ArrowDown, Check, Copy, FileText, Layers, Square } from "lucide-react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import { userInputSource } from "./pi-client";
import {
  splitAttachmentReferences,
  type ProviderSettings,
  type ThinkingLevel,
} from "@grimoire/core";
import { useI18n } from "../i18n/i18n";
import { ModelPicker } from "../providers/model-picker";
import {
  ExecutionControls,
  ApprovalRequests,
} from "../execution/execution-controls";
import { usePiMetrics } from "./metrics/pi-metrics";
import { TodoPanel } from "./todo/todo-panel";
import { useThreadTodos } from "./todo/use-thread-todos";
import { ActivityTimingProvider, useActivityDuration } from "./activity-timing";
import { useWorkspace } from "../workspaces/context";
import { useManualCompaction } from "./use-manual-compaction";
import { workspaceApi } from "../workspaces/api";
import {
  ComposerQueue,
  ComposerSendControls,
} from "./composer/composer-send-controls";
import { ComposerActions } from "./composer/composer-actions";
import { ComposerFiles } from "./composer/composer-attachments";
import { ComposerSkillsProvider } from "./composer/composer-skills";
import { ComposerSkillInput } from "./composer/composer-skill-input";
import {
  ContextMeterIcon,
  type ComposerCommand,
} from "./composer/composer-command-popover";
import { useChatHistory } from "./use-chat-history";
import { ConversationNavigation } from "./conversation-navigation";
import {
  splitAssistantActivity,
  groupAssistantActivity,
} from "./assistant-activity";
import {
  CurrentActivity,
  ToolActivity,
  ToolBatch,
  ToolCall,
  ToolDisclosureContext,
  activityFlowClassName,
  type ToolDisclosures,
} from "./tool-activity";

const assistantParts = {
  Text: Markdown,
  tools: { Fallback: ToolCall },
};

export const RunContinuationContext = createContext(false);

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
      <h1>{t("welcomeQuestion", { workspace: workspace.name })}</h1>
    </div>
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
  const inserting = useContext(RunContinuationContext);
  const [disclosures, setDisclosures] = useState<ToolDisclosures>(() => ({
    group: new Set(),
    tool: new Set(),
  }));
  const status = useAuiState((state) => state.message.status);
  const parts = useAuiState((state) => state.message.parts);
  const isLast = useAuiState((state) => state.message.isLast);
  const threadRunning = useAuiState((state) => state.thread.isRunning);
  const running = isLast && threadRunning;
  const cancelled =
    status?.type === "incomplete" && status.reason === "cancelled";
  const view = splitAssistantActivity(parts, status);
  // Keep turns that ran during the current active run expanded while queued
  // or inserted follow-up turns execute, then collapse the whole run together.
  // Clear insert handoff after external-store updates flush so a replacement
  // run's isRunning transition never drops the earlier turn mid-handoff.
  const [insertHandoff, setInsertHandoff] = useState(inserting);
  if (inserting && !insertHandoff) setInsertHandoff(true);
  else if (!inserting && threadRunning && insertHandoff)
    setInsertHandoff(false);
  useEffect(() => {
    if (inserting || !insertHandoff || threadRunning) return;
    const timer = window.setTimeout(() => setInsertHandoff(false), 0);
    return () => window.clearTimeout(timer);
  }, [inserting, insertHandoff, threadRunning]);
  const settledFinal =
    isLast &&
    (status?.type === "complete" ||
      (status?.type === "incomplete" && status.reason === "length"));
  const runContinuing =
    inserting || insertHandoff || (threadRunning && !settledFinal);
  const [heldOpen, setHeldOpen] = useState(view.phase !== "settled");
  const keepActivityOpen =
    view.phase === "settled" && heldOpen && runContinuing;
  if (view.phase !== "settled" && !heldOpen) setHeldOpen(true);
  else if (view.phase === "settled" && !runContinuing && heldOpen)
    setHeldOpen(false);
  const pauseActivityOpen =
    cancelled && isLast && !view.hasAnswer && !runContinuing;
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
            <ToolActivity
              phase={view.phase}
              keepOpen={keepActivityOpen}
              stopped={cancelled}
              defaultOpen={pauseActivityOpen}
              durationMs={durationMs}
            >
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
              (() => {
                const formatted = formatChatError(status.error, t);
                return !isLast ? (
                  <p className="mt-2 text-xs text-muted">{formatted.message}</p>
                ) : (
                  <ChatNotice
                    message={formatted.message}
                    details={formatted.details}
                  />
                );
              })()
            ))}
          {cancelled && isLast && !runContinuing && (
            <p
              className="stopped mt-2 flex items-center gap-[6px] text-[12px] leading-[18px] text-muted"
              role="status"
            >
              <Square size={12} className="shrink-0" />
              <span>{t("stopped")}</span>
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
  settings,
  onSelectModel,
  modelPending,
  ensureThread,
  chatNotice,
  onDismissNotice,
  connectionError,
}: {
  settings: ProviderSettings;
  onSelectModel: (providerId: string, model: string) => Promise<void>;
  modelPending: boolean;
  ensureThread: (selection?: DraftSelection) => Promise<string>;
  onOpenLink: (url: string) => void;
  queueActions: QueueActions;
  chatNotice?: ChatNoticeState | null;
  onDismissNotice?: () => void;
  connectionError?: { onRetry: () => void };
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
  }, [workspace.id, providerId, modelId, modelKey, settings.providers]);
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
  const isDraft = !extras.metadata.id || extras.metadata.id.startsWith("__");
  const initializeThread = async (overrideThinking?: ThinkingLevel) => {
    const draftModel =
      isDraft && config?.provider && config?.modelId
        ? { provider: config.provider, modelId: config.modelId }
        : undefined;
    const draftThinking =
      overrideThinking ?? (isDraft ? currentThinking : undefined);
    return ensureThread(
      isDraft && (draftModel || (draftThinking && draftThinking !== "off"))
        ? {
            ...(draftModel ? { model: draftModel } : {}),
            ...(draftThinking && draftThinking !== "off"
              ? { thinkingLevel: draftThinking }
              : {}),
          }
        : undefined,
    );
  };

  const needsProvider =
    providerId === "demo" ||
    !settings.providers.some((provider) => provider.id === providerId);
  const unavailable = extras.readiness && extras.readiness.state !== "ready";
  const threadId = extras.metadata.id;
  const {
    status: commandStatus,
    compacting,
    start,
    stop,
  } = useManualCompaction(
    workspace.id,
    threadId,
    extras.compaction.active && extras.compaction.reason === "manual",
  );
  const stopping = commandStatus?.state === "stopping";
  const sendDisabled =
    modelPending || Boolean(unavailable) || needsProvider || compacting;
  const compactUnavailable =
    compacting || extras.compaction.active
      ? t("compacting")
      : extras.status === "running" ||
          extras.retry.active ||
          extras.queue.steering.length ||
          extras.queue.followUp.length ||
          queueActions.pending ||
          modelPending
        ? t("compactBusy")
        : unavailable
          ? t("readinessUnavailable")
          : !threadId || threadId.startsWith("__") || !messages.length
            ? t("compactNoHistory")
            : undefined;
  const { contextUsedPercent } = metrics;
  const commands = useMemo<readonly ComposerCommand[]>(
    () => [
      {
        id: "compact",
        keywords: ["compress", "compact context", "压缩上下文"],
        label: t("compactCommand"),
        description:
          contextUsedPercent === null
            ? t("compactDescription")
            : t("compactDescriptionUsed", {
                percent: Math.round(contextUsedPercent),
              }),
        icon: <ContextMeterIcon percent={contextUsedPercent} />,
        unavailable: compactUnavailable,
      },
    ],
    [t, contextUsedPercent, compactUnavailable],
  );
  const executeCommand = (id: string) => {
    if (id !== "compact" || compactUnavailable) return;
    start();
  };
  const stopCompaction = compacting ? { run: stop, stopping } : undefined;
  return (
    <ThreadPrimitive.Root
      className={
        "thread [container-name:chat-pane] [container-type:inline-size] min-w-0 flex flex-1 min-h-0 flex-col relative"
      }
    >
      {/* Keep scroll intent and navigation observers local to each session. */}
      <div
        key={extras.state.threadId}
        className={
          "thread-body flex flex-1 min-h-0 min-w-0 relative [&:has(.conversation-navigation)_.thread-viewport]:pl-[52px] [@container_chat-pane_(max-width:_520px)]:[&:has(.conversation-navigation)_.thread-viewport]:pl-[44px]"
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
            <RunContinuationContext.Provider
              value={queueActions.pending === "insert"}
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
            </RunContinuationContext.Provider>
          </ChatMessages>
          {(chatNotice || connectionError || unavailable) && (
            <div className="chat-notices w-full max-w-[740px] mx-auto [@media_(min-width:_1500px)]:max-w-[800px]">
              {connectionError && (
                <ChatNotice
                  message={t("providerLoadFailed")}
                  tone="warning"
                  action={{
                    label: t("retryConnection"),
                    onClick: connectionError.onRetry,
                  }}
                />
              )}
              {unavailable && (
                <ChatNotice message={t("readinessUnavailable")} />
              )}
              {chatNotice && (
                <ChatNotice
                  message={chatNotice.message}
                  details={chatNotice.details}
                  tone={chatNotice.tone}
                  onDismiss={
                    chatNotice.dismissible ? onDismissNotice : undefined
                  }
                />
              )}
            </div>
          )}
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
        {(compacting ||
          commandStatus?.state === "error" ||
          commandStatus?.state === "stopped" ||
          (commandStatus?.state === "done" && extras.status !== "running")) && (
          <p
            className="mb-2 text-[12px] leading-[18px] text-muted"
            role={
              commandStatus?.stopFailed || commandStatus?.state === "error"
                ? "alert"
                : "status"
            }
          >
            {commandStatus?.stopFailed
              ? t("stopCompactionFailed")
              : stopping
                ? t("stoppingCompaction")
                : commandStatus?.state === "error"
                  ? (commandStatus.message ?? t("compactionFailed"))
                  : compacting
                    ? t("compacting")
                    : commandStatus?.state === "stopped"
                      ? t("compactionStopped")
                      : t("compacted")}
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
                commands={commands}
                onCommand={executeCommand}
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
                  <ExecutionControls ensureThread={() => initializeThread()} />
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
                        const id = await initializeThread(level);
                        if (!isDraft || extras.status === "running") {
                          await workspaceApi(
                            workspace.id,
                            `/pi/threads/${id}/thinking`,
                            { method: "POST", body: JSON.stringify({ level }) },
                          );
                          // Native thinking events preserve the streaming message.
                          if (extras.status !== "running")
                            await extras.refresh();
                        }
                      } else await extras.setThinkingLevel(level);
                    }}
                    onSelectModel={async (provider, modelId) => {
                      await extras.setModel({ provider, modelId });
                      await onSelectModel(provider, modelId);
                    }}
                    pending={modelPending}
                  />
                  <ComposerSendControls
                    disabled={sendDisabled}
                    stopCompaction={stopCompaction}
                  />
                </div>
              </div>
            </ComposerPrimitive.Root>
          </ComposerPrimitive.TriggerPopoverRoot>
        </ComposerSkillsProvider>
      </div>
    </ThreadPrimitive.Root>
  );
}
