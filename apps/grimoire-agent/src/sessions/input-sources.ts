import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesInputEcho } from "@grimoire/core";

type Source = {
  request: object;
  original: string;
  processed: string;
  mode?: "followUp" | "steer";
};
const messageText = (message: AgentMessage): string => {
  if (!("content" in message)) return "";
  return typeof message.content === "string"
    ? message.content
    : message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
};

/** Preserve host input through Pi's supported extension and persistence hooks. */
export class InputSources {
  private readonly requests = new AsyncLocalStorage<{
    threadId: string;
    text: string;
    request: object;
  }>();
  private readonly pending = new Map<string, Source[]>();
  private readonly messages = new WeakMap<object, string>();

  async send<T>(
    threadId: string,
    text: string,
    send: () => Promise<T>,
  ): Promise<T> {
    const request = {};
    try {
      return await this.requests.run({ threadId, text, request }, send);
    } catch (error) {
      this.pending.set(
        threadId,
        (this.pending.get(threadId) ?? []).filter(
          (source) => source.request !== request,
        ),
      );
      throw error;
    }
  }

  attach(pi: ExtensionAPI) {
    pi.on("input", (event, ctx) => {
      const id = ctx.sessionManager.getSessionId();
      const request =
        event.source === "extension" ? undefined : this.requests.getStore();
      const queue = this.pending.get(id) ?? [];
      queue.push({
        request: request?.request ?? {},
        original: request?.threadId === id ? request.text : event.text,
        processed: event.text,
        mode: event.streamingBehavior,
      });
      this.pending.set(id, queue);
    });
    pi.on("before_agent_start", (event, ctx) => {
      if (event.messageType !== "user") return;
      const queue = this.pending.get(ctx.sessionManager.getSessionId()) ?? [];
      const request = this.requests.getStore();
      const source =
        queue.find(
          (source) => !source.mode && source.request === request?.request,
        ) ?? [...queue].reverse().find((source) => !source.mode);
      this.pending.set(
        ctx.sessionManager.getSessionId(),
        queue.filter((entry) => entry.mode || entry === source),
      );
      if (source) source.processed = event.prompt;
    });
    pi.on("message_start", (event, ctx) => {
      if (event.message.role !== "user") return;
      const queue = this.pending.get(ctx.sessionManager.getSessionId()) ?? [];
      const text = messageText(event.message);
      const source = [undefined, "steer", "followUp"]
        .flatMap((mode) => queue.filter((entry) => entry.mode === mode))
        .find((entry) => matchesInputEcho(text, entry.processed));
      if (!source) return;
      queue.splice(queue.indexOf(source), 1);
      this.messages.set(event.message, source.original);
    });
    pi.on("message_end", (event) => {
      const originalText = this.messages.get(event.message);
      if (event.message.role === "user" && originalText !== undefined)
        return { message: { ...event.message, originalText } };
    });
    pi.on("session_shutdown", (_event, ctx) => {
      this.pending.delete(ctx.sessionManager.getSessionId());
    });
  }

  reconcile(
    threadId: string,
    queued: readonly { mode: "followUp" | "steer"; content: string }[],
  ) {
    this.pending.set(
      threadId,
      (this.pending.get(threadId) ?? []).filter(
        (source) =>
          !source.mode ||
          queued.some(
            (entry) =>
              entry.mode === source.mode &&
              matchesInputEcho(entry.content, source.processed),
          ),
      ),
    );
  }

  originalQueue(
    threadId: string,
    cleared: { steering: string[]; followUp: string[] },
  ) {
    const sources = [...(this.pending.get(threadId) ?? [])];
    const restore = (texts: string[], mode: "steer" | "followUp") =>
      texts.map((text) => {
        const index = sources.findIndex(
          (source) =>
            source.mode === mode && matchesInputEcho(text, source.processed),
        );
        return index < 0 ? text : sources.splice(index, 1)[0]!.original;
      });
    return {
      steering: restore(cleared.steering, "steer"),
      followUp: restore(cleared.followUp, "followUp"),
    };
  }

  clear(threadId: string) {
    this.pending.delete(threadId);
  }
}
