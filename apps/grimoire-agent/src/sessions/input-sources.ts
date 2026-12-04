import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  matchesInputEcho,
  normalizeSkillCommand,
  SkillReferenceError,
} from "@grimoire/core";
import { SkillSelectionError } from "../execution/policy-error.js";
import { errorMessage } from "../shared/errors.js";

type Source = {
  request: object;
  accept: () => void;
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
    accept: () => void;
    prepared?: () => void;
    valid?: () => boolean;
    failure?: Error;
  }>();
  private readonly owners = new Map<string, ExtensionAPI>();
  private readonly pending = new Map<string, Source[]>();
  private readonly messages = new WeakMap<object, string>();

  async send<T>(
    threadId: string,
    text: string,
    send: () => Promise<T>,
    valid?: () => boolean,
    onAccepted?: () => void,
    onPrepared?: () => void,
  ): Promise<T> {
    const request = {};
    let accepted = false;
    const accept = () => {
      if (accepted) return;
      accepted = true;
      onAccepted?.();
    };
    try {
      return await this.requests.run(
        {
          threadId,
          text,
          request,
          accept,
          prepared: onPrepared,
          valid: () => accepted || valid?.() !== false,
        },
        async () => {
          const result = await send();
          const failure = this.requests.getStore()?.failure;
          if (failure) throw failure;
          // Native acceptance ends this input's queue lifetime. Later automatic
          // work can inherit ALS after the original input has already been accepted.
          accept();
          return result;
        },
      );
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

  attach(
    pi: ExtensionAPI,
    isCurrent = () => true,
    getSkills: () => readonly { name: string; filePath: string }[] = () => [],
    getLocale: (threadId: string) => string | undefined = () => undefined,
  ) {
    pi.on("session_start", (_event, ctx) => {
      if (isCurrent()) this.owners.set(ctx.sessionManager.getSessionId(), pi);
    });
    pi.on("input", (event, ctx) => {
      // This host hook runs after third-party input handlers. Check before using
      // ctx: a stopped handler may return after its native session was disposed.
      if (!isCurrent() || this.requests.getStore()?.valid?.() === false)
        return { action: "handled" as const };
      const id = ctx.sessionManager.getSessionId();
      const request =
        event.source === "extension" ? undefined : this.requests.getStore();
      request?.prepared?.();
      const queue = this.pending.get(id) ?? [];
      let text: string;
      try {
        text = normalizeSkillCommand(event.text, getSkills());
      } catch (error) {
        if (!(error instanceof SkillReferenceError)) throw error;
        const message = errorMessage(getLocale(id), "skillSelectionChanged");
        if (request) request.failure = new SkillSelectionError(message);
        else ctx.ui.notify(message, "error");
        return { action: "handled" as const };
      }
      queue.push({
        request: request?.request ?? {},
        accept: request?.accept ?? (() => {}),
        original: request?.threadId === id ? request.text : event.text,
        processed: text,
        mode: event.streamingBehavior,
      });
      this.pending.set(id, queue);
      if (text !== event.text) return { action: "transform" as const, text };
    });
    pi.on("before_agent_start", (event, ctx) => {
      if (!isCurrent() || this.requests.getStore()?.valid?.() === false) {
        ctx.abort();
        return;
      }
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
      if (!isCurrent()) return;
      if (event.message.role !== "user") return;
      const queue = this.pending.get(ctx.sessionManager.getSessionId()) ?? [];
      const text = messageText(event.message);
      const source = [undefined, "steer", "followUp"]
        .flatMap((mode) => queue.filter((entry) => entry.mode === mode))
        .find((entry) => matchesInputEcho(text, entry.processed));
      if (!source) return;
      source.accept();
      queue.splice(queue.indexOf(source), 1);
      this.messages.set(event.message, source.original);
    });
    pi.on("message_end", (event) => {
      if (!isCurrent()) return;
      const originalText = this.messages.get(event.message);
      if (event.message.role === "user" && originalText !== undefined)
        return { message: { ...event.message, originalText } };
    });
    pi.on("session_shutdown", (_event, ctx) => {
      const id = ctx.sessionManager.getSessionId();
      if (this.owners.get(id) === pi) this.detach(id);
    });
  }

  detach(threadId: string) {
    this.owners.delete(threadId);
    this.clear(threadId);
  }

  acceptQueued(
    threadId: string,
    queued: { steering: readonly string[]; followUp: readonly string[] },
  ) {
    const request = this.requests.getStore();
    if (request?.threadId !== threadId) return;
    for (const source of this.pending.get(threadId) ?? []) {
      if (source.request !== request.request) continue;
      const texts = source.mode === "steer" ? queued.steering : queued.followUp;
      if (
        source.mode &&
        texts.some((text) => matchesInputEcho(text, source.processed))
      )
        source.accept();
    }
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
