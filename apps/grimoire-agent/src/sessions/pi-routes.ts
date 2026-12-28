import { Hono, type Context, type MiddlewareHandler } from "hono";
import { streamSSE } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  conversationSchema,
  MAX_ATTACHMENT_BYTES,
  permissionModeSchema,
  thinkingLevelSchema,
  findUserQuestion,
  userAnswerSchema,
} from "@grimoire/core";
import type {
  PiHostUiResponse,
  PiThreadMetadata,
} from "@assistant-ui/react-pi";
import { chatHistory } from "./chat-history.js";
import { PiService } from "./pi-service.js";
import { PolicyError, SkillSelectionError } from "../execution/policy-error.js";
import { CredentialsLockedError } from "../providers/secret-store.js";
import { errorMessage } from "../shared/errors.js";
import type { CatalogThread } from "../workspaces/catalog-reader.js";

type ThreadEnv = { Variables: { checkedThreadMetadata: PiThreadMetadata } };

const identifier = z.string().uuid();
const inputSchema = z
  .object({
    content: z
      .string()
      .max(100_000)
      .refine((value) => value.trim().length > 0),
    streamingBehavior: z.enum(["followUp", "steer"]).optional(),
  })
  .strict();

export function piRoutes(
  resolveService: (workspaceId?: string) => PiService,
  catalog?: {
    listThreads(
      workspaceId: string,
      input: { includeArchived?: boolean },
    ): Promise<CatalogThread[]>;
    workspacePath(workspaceId: string): string;
  },
) {
  const workspaceId = (c: Context) =>
    c.req.header("x-grimoire-workspace") || "default";
  const service = (c: Context) => resolveService(workspaceId(c));
  const app = new Hono<ThreadEnv>();
  app.onError((error, c) => {
    if (error instanceof CredentialsLockedError)
      return c.json(
        {
          error: errorMessage(
            c.req.header("accept-language"),
            "credentialsLocked",
          ),
        },
        423,
      );
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return c.json({ error: "Invalid Pi request." }, 400);
    if (error instanceof SkillSelectionError)
      return c.json({ error: error.message, code: error.code }, 403);
    if (error instanceof PolicyError)
      return c.json({ error: error.message }, 403);
    if (error.message.startsWith("Unknown Pi thread"))
      return c.json({ error: "Chat not found." }, 404);
    if (/Agent is already processing/i.test(error.message))
      return c.json(
        {
          error: errorMessage(c.req.header("accept-language"), "agentBusy"),
          code: "agent_busy",
        },
        409,
      );
    console.error("Pi request failed:", error.message);
    return c.json(
      { error: "Pi request failed. Check the Agent service logs." },
      500,
    );
  });
  const checkThread: MiddlewareHandler<ThreadEnv> = async (c, next) => {
    const id = identifier.parse(c.req.param("id"));
    const current = service(c);
    const snapshot = await (await current.supervisor()).getThread(id);
    if (snapshot.metadata.workspacePath !== current.workspace)
      throw new PolicyError("This chat belongs to a different workspace.");
    c.set("checkedThreadMetadata", snapshot.metadata);
    await next();
  };
  app.use("/threads/:id/*", checkThread);
  app.use("/threads/:id", checkThread);
  const idle = async (id: string, c: Context) => {
    const client = await service(c).supervisor();
    const snapshot = await client.getThread(id);
    if (snapshot.metadata.status === "running")
      throw new PolicyError(
        "Stop the running task before changing its configuration.",
      );
    return client;
  };
  app.get("/skills", async (c) => c.json(await service(c).availableSkills()));
  app.post(
    "/attachments",
    bodyLimit({
      maxSize: MAX_ATTACHMENT_BYTES + 64 * 1024,
      onError: (c) =>
        c.json({ error: "Attachment exceeds the 8 MiB limit." }, 413),
    }),
    async (c) => {
      const form = await c.req.formData();
      const file = form.get("file");
      if (!(file instanceof File))
        return c.json({ error: "Select a local file." }, 400);
      if (file.size > MAX_ATTACHMENT_BYTES)
        return c.json({ error: "Attachment exceeds the 8 MiB limit." }, 413);
      return c.json(
        await service(c).attachments.save(
          file.name,
          new Uint8Array(await file.arrayBuffer()),
          file.type,
        ),
        201,
      );
    },
  );
  app.get("/execution", (c) => c.json(service(c).execution()));
  app.get("/thinking-levels", async (c) => {
    await service(c).refreshCredentials();
    const { provider, modelId } = z
      .object({
        provider: z.string().min(1).max(200),
        modelId: z.string().min(1).max(200),
      })
      .parse(c.req.query());
    return c.json({ levels: service(c).thinkingLevels(provider, modelId) });
  });
  app.get("/threads", async (c) => {
    const requested = c.req.query("workspacePath");
    const includeArchived = c.req.query("includeArchived") === "true";
    if (catalog) {
      const id = workspaceId(c);
      if (requested && requested !== catalog.workspacePath(id))
        throw new PolicyError("Workspace is configured by the server.");
      return c.json(await catalog.listThreads(id, { includeArchived }));
    }
    if (requested && requested !== service(c).workspace)
      throw new PolicyError("Workspace is configured by the server.");
    return c.json(
      await (await service(c).supervisor()).listThreads({ includeArchived }),
    );
  });
  app.post("/threads", async (c) => {
    await service(c).prepareIntegrations();
    const body = z
      .object({
        title: z.string().max(200).optional(),
        workspacePath: z.string().optional(),
        initialMessage: inputSchema.optional(),
      })
      .strict()
      .parse(await c.req.json());
    if (body.workspacePath && body.workspacePath !== service(c).workspace)
      throw new PolicyError("Workspace is configured by the server.");
    const snapshot = await (
      await service(c).supervisor()
    ).createThread({
      title:
        body.title ??
        (c.req.header("accept-language")?.startsWith("en")
          ? "New chat"
          : "新聊天"),
    });
    service(c).locale(snapshot.metadata.id, c.req.header("accept-language"));
    if (body.initialMessage) {
      service(c).rememberFirstInput(
        snapshot.metadata.id,
        body.initialMessage.content,
      );
      await service(c).refreshCredentials();
      await (
        await service(c).supervisor()
      ).sendMessage(snapshot.metadata.id, body.initialMessage);
    }
    return c.json(snapshot, 201);
  });
  app.post("/import", async (c) => {
    const conversation = conversationSchema
      .extend({ id: identifier })
      .parse(await c.req.json());
    if (!conversation.messages.length) return c.json({ id: null });
    return c.json({ id: await service(c).importConversation(conversation) });
  });
  app.get("/threads/:id", async (c) =>
    c.json(
      chatHistory(
        await (await service(c).supervisor()).getThread(c.req.param("id")),
      ),
    ),
  );
  app.patch("/threads/:id", async (c) => {
    const { title } = z
      .object({ title: z.string().trim().min(1).max(200) })
      .strict()
      .parse(await c.req.json());
    await service(c).renameThread(c.req.param("id"), title);
    return c.body(null, 204);
  });
  app.delete("/threads/:id", async (c) => {
    const id = c.req.param("id");
    await service(c).deleteThread(id);
    return c.body(null, 204);
  });
  app.post("/threads/:id/messages", async (c) => {
    const { input } = z
      .object({ input: inputSchema })
      .strict()
      .parse(await c.req.json());
    const id = c.req.param("id");
    const current = service(c);
    await current.refreshCredentials();
    await (
      await current.supervisor()
    ).sendMessage(id, input, async (valid) => {
      await current.prepareIntegrations(id, valid);
      if (valid()) {
        current.locale(id, c.req.header("accept-language"));
        current.rememberFirstInput(id, input.content);
      }
    });
    return c.body(null, 204);
  });
  app.post("/threads/:id/compact", async (c) => {
    const current = service(c);
    const result = await current.compactThread(c.req.param("id"));
    const locale = c.req.header("accept-language");
    switch (result) {
      case "compacted":
        return c.body(null, 204);
      case "busy":
        return c.json({ error: errorMessage(locale, "compactionBusy") }, 409);
      case "empty":
        return c.json({ error: errorMessage(locale, "compactionEmpty") }, 422);
      case "cancelled":
        return c.json(
          { code: "aborted", error: errorMessage(locale, "aborted") },
          409,
        );
      case "failed":
        return c.json({ error: errorMessage(locale, "compactionFailed") }, 502);
    }
  });
  app.post("/threads/:id/compact/cancel", async (c) => {
    await (await service(c).supervisor()).cancelCompaction(c.req.param("id"));
    return c.body(null, 204);
  });
  app.post("/threads/:id/cancel", async (c) => {
    await (await service(c).supervisor()).cancelRun(c.req.param("id"));
    return c.body(null, 204);
  });
  app.post("/threads/:id/queue/clear", async (c) =>
    c.json(await (await service(c).supervisor()).clearQueue(c.req.param("id"))),
  );
  app.post("/threads/:id/queue/insert", async (c) =>
    c.json(
      await (await service(c).supervisor()).insertQueue(c.req.param("id")),
    ),
  );
  app.post("/threads/:id/model", async (c) => {
    await service(c).refreshCredentials();
    const { provider, modelId } = z
      .object({
        provider: z.string().min(1).max(200),
        modelId: z.string().min(1).max(200),
      })
      .strict()
      .parse(await c.req.json());
    await service(c).setModel(c.req.param("id"), provider, modelId);
    return c.body(null, 204);
  });
  app.post("/threads/:id/thinking", async (c) => {
    await service(c).refreshCredentials();
    const { level } = z
      .object({ level: thinkingLevelSchema })
      .strict()
      .parse(await c.req.json());
    await service(c).setThinking(c.req.param("id"), level);
    return c.body(null, 204);
  });
  for (const action of ["archive", "unarchive"] as const)
    app.post(`/threads/:id/${action}`, async (c) => {
      const client = await idle(c.req.param("id"), c);
      await (action === "archive"
        ? client.archiveThread(c.req.param("id"))
        : client.unarchiveThread(c.req.param("id")));
      return c.body(null, 204);
    });
  app.get("/threads/:id/execution", async (c) => {
    await (await service(c).supervisor()).getThread(c.req.param("id"));
    return c.json(service(c).execution(c.req.param("id")));
  });
  app.put("/threads/:id/execution", async (c) => {
    const { mode, acknowledgeFullAccess } = z
      .object({
        mode: permissionModeSchema,
        acknowledgeFullAccess: z.boolean().optional(),
      })
      .strict()
      .parse(await c.req.json());
    service(c).policy.setMode(c.req.param("id"), mode, acknowledgeFullAccess);
    return c.json(service(c).execution(c.req.param("id")));
  });
  app.get("/threads/:id/metrics", async (c) => {
    await service(c).refreshCredentials();
    const current = service(c);
    const id = c.req.param("id");
    const metadata = c.get("checkedThreadMetadata");
    const model = current.metricsModel(
      metadata.config?.provider,
      metadata.config?.modelId,
    );
    return c.json({
      ...current.sessionUsage(id, metadata.sessionFile),
      contextUsedPercent:
        model.contextWindow &&
        metadata.contextUsage?.contextWindow === model.contextWindow
          ? metadata.contextUsage.percent
          : null,
      model,
    });
  });
  app.get("/threads/:id/todos", async (c) =>
    c.json(await service(c).getTodos(c.req.param("id"))),
  );
  app.post("/threads/:id/title", async (c) => {
    await service(c).refreshCredentials();
    return c.json({ title: await service(c).generateTitle(c.req.param("id")) });
  });
  app.get("/models", async (c) =>
    c.json(await (await service(c).supervisor()).getAvailableModels()),
  );
  app.post("/threads/:id/host-ui", async (c) => {
    const { response } = z
      .object({
        response: z.union([
          z
            .object({
              requestId: z.string().min(1).max(200),
              confirmed: z.boolean(),
            })
            .strict(),
          z
            .object({
              requestId: z.string().min(1).max(200),
              value: z.string().max(100_000),
            })
            .strict(),
          z
            .object({
              requestId: z.string().min(1).max(200),
              dismissed: z.literal(true),
            })
            .strict(),
        ]),
      })
      .strict()
      .parse(await c.req.json());
    const client = await service(c).supervisor();
    const snapshot = await client.getThread(c.req.param("id"));
    const request = snapshot.hostUiRequests?.find(
      (request) => request.id === response.requestId,
    );
    if (!request)
      return c.json(
        { error: "Approval is no longer pending in this chat." },
        409,
      );
    if (
      request.kind === "confirm"
        ? !("confirmed" in response)
        : "confirmed" in response
    )
      return c.json(
        { error: "Response does not match the pending request." },
        400,
      );
    if (
      request.kind === "select" &&
      "value" in response &&
      !request.options.includes(response.value)
    )
      return c.json({ error: "Select a listed option." }, 400);
    if (
      request.kind === "input" &&
      findUserQuestion(snapshot.messages, request.toolCallId) &&
      "value" in response &&
      !userAnswerSchema.safeParse(response.value).success
    )
      return c.json({ error: "Enter an answer before continuing." }, 400);
    await client.respondToHostUiRequest(
      c.req.param("id"),
      response satisfies PiHostUiResponse,
    );
    return c.body(null, 204);
  });
  app.get("/threads/:id/events", async (c) => {
    const client = await service(c).supervisor();
    const id = c.req.param("id");
    await client.getThread(id);
    return streamSSE(c, async (stream) => {
      let end!: () => void;
      const closed = new Promise<void>((resolve) => {
        end = resolve;
      });
      let writes = Promise.resolve();
      const unsubscribe = client.subscribe(
        id,
        (event) => {
          writes = writes
            .then(async () => {
              if (!stream.aborted)
                await stream.writeSSE({
                  data: JSON.stringify(
                    event.type === "snapshot"
                      ? { ...event, snapshot: chatHistory(event.snapshot) }
                      : event,
                  ),
                });
            })
            .catch(() => end());
        },
        { includeSnapshot: c.req.query("snapshot") !== "false" },
      );
      stream.onAbort(end);
      const heartbeat = setInterval(() => {
        writes = writes
          .then(async () => {
            if (!stream.aborted) await stream.write(": ping\n\n");
          })
          .catch(() => end());
      }, 15_000);
      try {
        await closed;
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
  });
  return app;
}
