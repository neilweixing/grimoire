import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { chatRequestSchema, type AgentStreamEvent } from "@grimoire/core";
import {
  createGrimoireAgent,
  modelContextWindow,
  toPiMessages,
} from "../providers/agent.js";
import { errorMessage } from "../shared/errors.js";
import { CredentialsLockedError } from "../providers/secret-store.js";
import { RunMetricsCollector } from "../sessions/metrics.js";
import type { AppContext } from "./shared.js";

/**
 * Legacy `/api/chat` compatibility endpoint. It remains registered during the
 * architecture refactor; deprecate it through a separate process if needed.
 */
export function legacyChatRoutes(ctx: AppContext) {
  const { settings } = ctx;
  const app = new Hono();
  app.post("/api/chat", async (c) => {
    await settings.refreshCredentials().catch(() => false);
    const parsed = chatRequestSchema.safeParse(await c.req.json());
    if (!parsed.success)
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "invalidMessages",
          ),
        },
        400,
      );
    let agent;
    const provider = settings.active();
    if (provider && settings.credentialsLocked(provider.id))
      throw new CredentialsLockedError(c.req.header("accept-language"));
    const metrics = new RunMetricsCollector(
      provider?.model ?? "grimoire-demo",
      provider?.id ?? "demo",
      modelContextWindow(provider),
    );
    try {
      agent = createGrimoireAgent(
        provider,
        c.req.header("accept-language")?.startsWith("en") ? "en" : "zh",
        parsed.data.thinkingLevel,
        (event) => metrics.observeProviderEvent(event),
        await settings.auth.runtime(),
      );
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : errorMessage(
                  c.req.header("accept-language"),
                  "invalidProvider",
                ),
        },
        400,
      );
    }
    const history = toPiMessages(parsed.data.messages, agent.state.model);
    const prompt = history.pop();
    if (!prompt || prompt.role !== "user")
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "missingMessage",
          ),
        },
        400,
      );
    agent.state.messages = [...agent.state.messages, ...history];
    return streamSSE(c, async (stream) => {
      const emit = (event: AgentStreamEvent) =>
        stream.writeSSE({ data: JSON.stringify(event) });
      const timeout = setTimeout(() => agent.abort(), 120_000);
      stream.onAbort(() => agent.abort());
      const unsubscribe = agent.subscribe(async (event) => {
        if (stream.aborted) return;
        if (metrics.observe(event))
          await emit({ type: "metrics", metrics: metrics.snapshot() });
        if (
          event.type === "message_update" &&
          event.assistantMessageEvent.type === "text_delta"
        ) {
          await emit({
            type: "text-delta",
            delta: event.assistantMessageEvent.delta,
          });
        } else if (event.type === "tool_execution_start") {
          await emit({
            type: "tool-start",
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            args: event.args,
          });
        } else if (event.type === "tool_execution_end") {
          await emit({
            type: "tool-result",
            toolCallId: event.toolCallId,
            result: event.result.details ?? event.result.content,
            isError: event.isError,
          });
        } else if (
          event.type === "message_end" &&
          event.message.role === "assistant"
        ) {
          if (
            event.message.stopReason === "error" ||
            event.message.stopReason === "aborted"
          ) {
            await emit({
              type: "error",
              message:
                event.message.errorMessage ||
                errorMessage(c.req.header("accept-language"), "aborted"),
            });
          }
        }
      });
      try {
        await agent.prompt(prompt);
        if (!stream.aborted)
          await emit({ type: "metrics", metrics: metrics.snapshot() });
        if (!stream.aborted) await emit({ type: "done" });
      } catch (error) {
        if (!stream.aborted)
          await emit({
            type: "error",
            message:
              error instanceof Error
                ? error.message
                : errorMessage(c.req.header("accept-language"), "agentFailed"),
          });
      } finally {
        clearTimeout(timeout);
        unsubscribe();
        agent.abort();
      }
    });
  });
  return app;
}
