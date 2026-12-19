import type {
  PiAgentMessage,
  PiClient,
  PiThreadSnapshot,
  PiUserMessage,
} from "@assistant-ui/react-pi";
import {
  matchesInputEcho,
  parseSkillAlias,
  parseSkillReference,
} from "@grimoire/core";

type SourcedUserMessage = PiUserMessage & {
  originalText?: string;
  expandedContent?: PiUserMessage["content"];
};
export const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .flatMap((part: unknown) => {
            if (!part || typeof part !== "object") return [];
            const value = part as Record<string, unknown>;
            return value.type === "text" && typeof value.text === "string"
              ? [value.text]
              : [];
          })
          .join("\n")
      : "";

/** Present original input to react-pi while retaining native Skill context for disclosure. */
export function projectUserInput(
  message: PiAgentMessage,
  fallback?: string,
): PiAgentMessage {
  if (message.role !== "user") return message;
  const source = message as SourcedUserMessage;
  const originalText =
    typeof source.originalText === "string" ? source.originalText : fallback;
  if (originalText === undefined) return message;
  return {
    ...source,
    originalText,
    expandedContent: source.expandedContent ?? source.content,
    content:
      typeof source.content === "string"
        ? originalText
        : [
            { type: "text", text: originalText },
            ...source.content.filter((part) => part.type !== "text"),
          ],
  } as SourcedUserMessage;
}

export function userInputSource(
  messages: readonly PiAgentMessage[],
  timestamp: number | undefined,
  text: string,
) {
  const source = messages.find(
    (message) =>
      message.role === "user" &&
      message.timestamp === timestamp &&
      textOf(message.content) === text,
  ) as SourcedUserMessage | undefined;
  return source && typeof source.originalText === "string"
    ? {
        originalText: source.originalText,
        expandedText: textOf(source.expandedContent ?? source.content),
      }
    : undefined;
}

/** Keep transport-specific presentation outside the dependency's controller and projector. */
export function createGrimoirePiClient(client: PiClient): PiClient {
  const pending = new Map<string, { text: string }[]>();
  const project = (id: string, message: PiAgentMessage) =>
    projectUserInput(
      message,
      message.role === "user"
        ? pending
            .get(id)
            ?.find((source) =>
              matchesInputEcho(textOf(message.content), source.text),
            )?.text
        : undefined,
    );
  const snapshot = (id: string, value: PiThreadSnapshot) => ({
    ...value,
    messages: value.messages.map((message) => project(id, message)),
  });
  return {
    ...client,
    getThread: async (id) => snapshot(id, await client.getThread(id)),
    sendMessage: async (id, input) => {
      const source = { text: input.content };
      if (
        input.content.startsWith("/skill:") ||
        parseSkillAlias(input.content) ||
        parseSkillReference(input.content)
      )
        pending.set(id, [...(pending.get(id) ?? []), source]);
      try {
        await client.sendMessage(id, input);
      } catch (error) {
        pending.set(
          id,
          (pending.get(id) ?? []).filter((entry) => entry !== source),
        );
        throw error;
      }
    },
    subscribe: (id, listener, options) =>
      client.subscribe(
        id,
        (event) => {
          if (event.type === "snapshot")
            listener({ ...event, snapshot: snapshot(id, event.snapshot) });
          else if (
            event.type === "message_start" ||
            event.type === "message_end"
          ) {
            const message = project(id, event.message);
            listener({ ...event, message });
            if (event.type === "message_end" && message.role === "user") {
              const queue = pending.get(id) ?? [];
              const index = queue.findIndex(
                (entry) => entry.text === textOf(message.content),
              );
              if (index !== -1) queue.splice(index, 1);
              if (!queue.length) pending.delete(id);
            }
          } else listener(event);
        },
        options,
      ),
    ...(client.clearQueue
      ? {
          clearQueue: async (id: string) => {
            const cleared = await client.clearQueue!(id);
            pending.delete(id);
            return cleared;
          },
        }
      : {}),
  };
}
