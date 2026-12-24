import { createServer, type Server } from "node:http";
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { loadSystemPrompt } from "../apps/grimoire-agent/src/prompts/index";
import { responseStylePrompt } from "../apps/grimoire-agent/src/prompts/response-style";
import { WorkspaceRegistry } from "../apps/grimoire-agent/src/workspaces/workspaces";
import { activityDurations } from "../apps/grimoire-web/src/chat/activity-timing";
import { threadMetricsResponseSchema } from "../packages/grimoire-core/src/metrics";
import {
  findUserQuestion,
  type AskUserInput,
} from "../packages/grimoire-core/src/user-questions";

let directory: string;
let service: PiService;
let settings: SettingsStore;
let server: Server;
let offeredTools: string[];
let titleRequests: number;
let titleResponse: string;
let toolRounds: number;
let repeatApprovals: boolean;
let firstReplyGate: Promise<void> | undefined;
let titleReplyGate: Promise<void> | undefined;
let questionInput:
  (Omit<AskUserInput, "options"> & { options?: string[] | null }) | undefined;
let offeredQuestion: unknown;
let malformedQuestionOptions: boolean;
let generationRequests: number;
let modelRequests: {
  model: string;
  reasoning_effort?: string;
  messages: { role: string; content: unknown }[];
  tools?: unknown[];
}[];
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-native-"));
  offeredTools = [];
  titleRequests = 0;
  titleResponse = '{"title":"Create a small file"}';
  toolRounds = 1;
  repeatApprovals = false;
  firstReplyGate = undefined;
  titleReplyGate = undefined;
  questionInput = undefined;
  offeredQuestion = undefined;
  malformedQuestionOptions = false;
  generationRequests = 0;
  modelRequests = [];
  server = createServer(async (request, response) => {
    let payload = "";
    for await (const chunk of request) payload += chunk;
    const body = JSON.parse(payload);
    modelRequests.push(body);
    if (!body.tools?.length) {
      titleRequests++;
      if (titleReplyGate) await titleReplyGate;
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunk = {
        id: "title-fixture",
        object: "chat.completion.chunk",
        created: 1,
        model: "test-model",
      };
      response.write(
        `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: "assistant", content: titleResponse }, finish_reason: null }] })}\n\n`,
      );
      response.write(
        `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
      );
      response.end("data: [DONE]\n\n");
      return;
    }
    offeredTools = body.tools.map(
      (tool: { function: { name: string } }) => tool.function.name,
    );
    offeredQuestion = body.tools.find(
      (tool: { function: { name: string } }) =>
        tool.function.name === "ask_user",
    );
    generationRequests++;
    if (firstReplyGate) {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(
        `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "Hidden fixture reasoning" }, finish_reason: null }] })}\n\n`,
      );
      await firstReplyGate;
    }
    const toolResult =
      toolRounds === 1
        ? body.messages.at(-1).role === "tool"
        : body.messages.filter(
            (message: { role: string }) => message.role === "tool",
          ).length >= toolRounds;
    const text = JSON.stringify(
      body.messages.findLast(
        (message: { role: string }) => message.role === "user",
      )?.content,
    );
    const path = /cancel/.test(text)
      ? "cancel.txt"
      : /deny/.test(text)
        ? "deny.txt"
        : "approved.txt";
    const chunk = {
      id: "fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: "test-model",
    };
    if (!response.headersSent)
      response.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (choices: unknown[], usage?: unknown) =>
      response.write(
        `data: ${JSON.stringify({ ...chunk, choices, ...(usage ? { usage } : {}) })}\n\n`,
      );
    send([
      {
        index: 0,
        delta: toolResult
          ? {
              role: "assistant",
              content: questionInput
                ? body.messages.at(-1).content
                : "Finished.",
            }
          : {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: crypto.randomUUID(),
                  type: "function",
                  function: {
                    name: questionInput
                      ? "ask_user"
                      : toolRounds > 1 && !repeatApprovals
                        ? "read"
                        : "write",
                    arguments: JSON.stringify(
                      (questionInput &&
                      malformedQuestionOptions &&
                      !body.messages.some(
                        (message: { role: string }) => message.role === "tool",
                      )
                        ? {
                            ...questionInput,
                            options: JSON.stringify(questionInput.options),
                          }
                        : questionInput) ??
                        (toolRounds > 1 && !repeatApprovals
                          ? { path: "source.txt" }
                          : {
                              path: join(directory, path),
                              content: "Approved code",
                            }),
                    ),
                  },
                },
              ],
            },
        finish_reason: null,
      },
    ]);
    send([
      {
        index: 0,
        delta: {},
        finish_reason: toolResult ? "stop" : "tool_calls",
      },
    ]);
    send([], {
      prompt_tokens: 100,
      completion_tokens: 10,
      total_tokens: 110,
      prompt_tokens_details: { cached_tokens: 20 },
    });
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  settings = new SettingsStore(join(directory, "providers.json"));
  settings.save(
    {
      name: "Fixture",
      kind: "openai-compatible",
      model: "test-model",
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      apiKey: "fixture-key",
      contextWindow: 1000,
      models: ["test-model", "another-model"],
      modelOverrides: {
        "test-model": { thinkingLevels: ["off", "high"] },
        "another-model": {
          thinkingLevels: ["off", "high"],
          contextWindow: 64000,
          maxTokens: 2048,
          input: ["text", "image"],
        },
      },
    },
    "fixture",
  );
  settings.activate("fixture");
  service = new PiService(settings, {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
  });
});
afterEach(async () => {
  if (service) await service.dispose();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(directory, { recursive: true, force: true });
});
async function waitFor<T>(
  read: () => Promise<T>,
  accept: (value: T) => boolean,
): Promise<T> {
  const deadline = Date.now() + 5000;
  while (true) {
    const value = await read();
    if (accept(value)) return value;
    if (Date.now() > deadline)
      throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}
it("preserves native extension and Skill prompts across locales and isolates titles", async () => {
  const skills = join(directory, "home-agents", "skills", "prompt-fixture");
  mkdirSync(skills, { recursive: true });
  service.extensionFactories.push((pi) => {
    pi.on("before_agent_start", (event) => ({
      systemPrompt: event.systemPrompt + "\nNative extension prompt sentinel",
    }));
  });
  writeFileSync(
    join(skills, "SKILL.md"),
    "---\nname: prompt-fixture\ndescription: Native Skill prompt sentinel\n---\nFixture instructions.\n",
  );
  const supervisor = await service.supervisor();
  const english = await supervisor.createThread();
  const chinese = await supervisor.createThread();
  const runs = [
    { thread: english, locale: "en", language: "English", task: "english" },
    {
      thread: chinese,
      locale: "zh",
      language: "Simplified Chinese",
      task: "chinese",
    },
  ] as const;
  await Promise.all(
    runs.map(async ({ thread, locale, task }) => {
      service.locale(thread.metadata.id, locale);
      service.policy.setMode(thread.metadata.id, "read-only");
      await supervisor.sendMessage(thread.metadata.id, {
        content: `write deny.txt for ${task}`,
      });
      await waitFor(
        () => supervisor.getThread(thread.metadata.id),
        (value) => value.metadata.status === "idle",
      );
      await service.generateTitle(thread.metadata.id);
    }),
  );
  const systemText = (request: (typeof modelRequests)[number]) =>
    request.messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n");
  const chatRequests = modelRequests.filter((request) => request.tools?.length);
  expect(chatRequests).toHaveLength(4);
  for (const { task, language } of runs) {
    const requests = chatRequests.filter((request) =>
      request.messages.some(
        (message) =>
          message.role === "user" &&
          JSON.stringify(message.content).includes(`for ${task}`),
      ),
    );
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      const prompt = systemText(request);
      expect(prompt).toContain(loadSystemPrompt({ scene: "agent" }));
      expect(prompt).toContain("Native extension prompt sentinel");
      expect(prompt).toContain("Native Skill prompt sentinel");
      expect(prompt.split(responseStylePrompt)).toHaveLength(2);
      expect(prompt).toContain(`Respond in ${language}.`);
      expect(prompt).not.toContain(
        `Respond in ${language === "English" ? "Simplified Chinese" : "English"}.`,
      );
    }
  }
  const titles = modelRequests.filter((request) => !request.tools?.length);
  expect(titles).toHaveLength(2);
  for (const request of titles)
    expect(systemText(request)).toBe(loadSystemPrompt({ scene: "title" }));

  const previous = modelRequests.length;
  service.locale(english.metadata.id, "zh");
  await supervisor.sendMessage(english.metadata.id, {
    content: "write deny.txt again",
  });
  await waitFor(
    () => supervisor.getThread(english.metadata.id),
    (value) => value.metadata.status === "idle",
  );
  const next = modelRequests
    .slice(previous)
    .filter((request) => request.tools?.length);
  expect(next).toHaveLength(2);
  for (const request of next) {
    const prompt = systemText(request);
    expect(prompt).toContain("Respond in Simplified Chinese.");
    expect(prompt).not.toContain("Respond in English.");
    expect(prompt.split(responseStylePrompt)).toHaveLength(2);
    expect(prompt).toContain("Native extension prompt sentinel");
  }
});

it("finishes a native run beyond twenty model turns without a forced cancellation", async () => {
  toolRounds = 24;
  mkdirSync(join(directory, "workspace"), { recursive: true });
  writeFileSync(
    join(directory, "workspace", "source.txt"),
    "Long task fixture",
  );
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread({ title: "Long task" });
  await supervisor.sendMessage(metadata.id, { content: "Read all steps" });
  const completed = await waitFor(
    () => supervisor.getThread(metadata.id),
    (value) => value.metadata.status !== "running",
  );
  expect(completed.messages.at(-1)).toMatchObject({
    role: "assistant",
    stopReason: "stop",
    content: [{ type: "text", text: "Finished." }],
  });
  expect(service.getMetrics(metadata.id)[0]).toMatchObject({
    modelCalls: 25,
    toolCalls: 24,
  });
});

it("keeps a long run alive beyond ten minutes and still allows stopping during approval", async () => {
  toolRounds = 4;
  repeatApprovals = true;
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread({
    title: "Approval wait",
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await supervisor.sendMessage(metadata.id, {
      content: "write approved.txt",
    });
    let previousRequest: string | undefined;
    for (let step = 0; step < 3; step++) {
      await vi.waitFor(async () => {
        const pending = await supervisor.getThread(metadata.id);
        expect(pending.hostUiRequests).toHaveLength(1);
        expect(pending.hostUiRequests![0]!.id).not.toBe(previousRequest);
      });
      // Each approval stays within its own five-minute expiry while the run exceeds ten minutes.
      await vi.advanceTimersByTimeAsync(240_000);
      const pending = await supervisor.getThread(metadata.id);
      expect(pending.metadata.status).toBe("running");
      expect(
        (await supervisor.listThreads()).find(
          (thread) => thread.id === metadata.id,
        )?.status,
      ).toBe("running");
      expect(pending.hostUiRequests).toHaveLength(1);
      if (step < 2) {
        previousRequest = pending.hostUiRequests![0]!.id;
        await supervisor.respondToHostUiRequest(metadata.id, {
          requestId: previousRequest,
          confirmed: true,
        });
      }
    }
    await supervisor.cancelRun(metadata.id);
    const cancelled = await supervisor.getThread(metadata.id);
    expect(cancelled.metadata.status).not.toBe("running");
    expect(
      (await supervisor.listThreads()).find(
        (thread) => thread.id === metadata.id,
      )?.status,
    ).not.toBe("running");
    expect(cancelled.hostUiRequests ?? []).toEqual([]);
    expect(readFileSync(join(directory, "approved.txt"), "utf8")).toBe(
      "Approved code",
    );
  } finally {
    vi.useRealTimers();
  }
});

it("uses native tools, persists sessions, and records real usage after one-time approval", async () => {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread({
    title: "Approval test",
  });
  const id = metadata.id;
  await supervisor.sendMessage(id, { content: "write approved.txt" });
  const pending = await waitFor(
    () => supervisor.getThread(id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  expect(existsSync(join(directory, "approved.txt"))).toBe(false);
  expect(offeredTools.sort()).toEqual([
    "ask_user",
    "bash",
    "edit",
    "inspect_dataset",
    "ls",
    "read",
    "todo",
    "write",
  ]);
  const request = pending.hostUiRequests![0];
  expect(request).toMatchObject({ kind: "confirm" });
  expect(JSON.stringify(request)).toContain("Approved code");
  const routes = piRoutes(() => service);
  const waitingMetrics = threadMetricsResponseSchema.parse(
    await (await routes.request(`/threads/${id}/metrics`)).json(),
  );
  expect(waitingMetrics).toMatchObject({
    totalTokens: 110,
    contextUsedPercent: expect.any(Number),
  });
  expect(waitingMetrics.contextUsedPercent).toBeGreaterThan(0);
  const other = await supervisor.createThread();
  const answer = (thread: string) =>
    routes.request(`/threads/${thread}/host-ui`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        response: { requestId: request.id, confirmed: true },
      }),
    });
  expect((await answer(other.metadata.id)).status).toBe(409);
  expect((await answer(id)).status).toBe(204);
  expect((await answer(id)).status).toBe(409);
  const finished = await waitFor(
    () => supervisor.getThread(id),
    (value) => value.metadata.status !== "running",
  );
  expect(JSON.stringify(finished.messages)).not.toContain('"isError":true');
  const lastAssistant = finished.messages.findLast(
    (message) => message.role === "assistant",
  )!;
  const elapsed = activityDurations(finished.messages).get(
    lastAssistant.timestamp as number,
  );
  expect(elapsed).toEqual(expect.any(Number));
  expect(elapsed).toBeGreaterThanOrEqual(0);
  expect(readFileSync(join(directory, "approved.txt"), "utf8")).toBe(
    "Approved code",
  );
  expect(service.getMetrics(id)).toHaveLength(1);
  expect(service.getMetrics(id)[0]).toMatchObject({
    modelCalls: 2,
    toolCalls: 1,
    totalTokens: 220,
    usageComplete: true,
    cacheReadTokens: 40,
  });
  const metricsResponse = threadMetricsResponseSchema.parse(
    await (await routes.request(`/threads/${id}/metrics`)).json(),
  );
  expect(metricsResponse).toMatchObject({
    totalTokens: 220,
    latestCacheHitRate: 0.2,
  });
  expect(metricsResponse.model).toEqual({
    providerId: "fixture",
    modelId: "test-model",
    contextWindow: 1000,
  });
  expect(
    readFileSync(join(directory, "pi", "audit.jsonl"), "utf8"),
  ).not.toContain("Approved code");
  await service.dispose();
  service = new PiService(
    new SettingsStore(join(directory, "providers.json")),
    {
      dataDir: join(directory, "pi"),
      workspace: join(directory, "workspace"),
      globalSkillRoot: join(directory, "home-agents"),
      systemSkillRoot: join(directory, "system-skills"),
    },
  );
  const reopened = await service.supervisor();
  expect(
    (await reopened.listThreads()).some((thread) => thread.id === id),
  ).toBe(true);
  expect((await reopened.getThread(id)).messages.length).toBeGreaterThan(2);
  const coldRoutes = piRoutes(() => service);
  const readThread = vi.spyOn(reopened, "getThread");
  try {
    expect(
      await (await coldRoutes.request(`/threads/${id}/metrics`)).json(),
    ).toEqual(metricsResponse);
    expect(readThread).toHaveBeenCalledTimes(1);
  } finally {
    readThread.mockRestore();
  }
}, 15000);
it("denies writes in read-only mode without asking for approval", async () => {
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  service.policy.setMode(metadata.id, "read-only");
  await supervisor.sendMessage(metadata.id, { content: "write deny.txt" });
  const completed = await waitFor(
    () => supervisor.getThread(metadata.id),
    (value) => value.metadata.status !== "running",
  );
  expect(completed.hostUiRequests ?? []).toEqual([]);
  expect(JSON.stringify(completed.messages)).toContain("Permission denied");
  expect(existsSync(join(directory, "deny.txt"))).toBe(false);
});
it.each([
  {
    mode: "read-only" as const,
    options: undefined,
    answer: "Use a dedicated branch",
  },
  {
    mode: "workspace" as const,
    options: null,
    answer: "Use the strict model's free-text answer",
  },
  {
    mode: "workspace" as const,
    options: ["Small change", "Full refactor"],
    answer: "Small change",
  },
  {
    mode: "workspace" as const,
    options: ["Small change", "Full refactor"],
    answer: "Another approach\nwith details",
  },
])(
  "resumes the native run with the user's answer in $mode mode ($answer)",
  async ({ mode, options, answer }) => {
    questionInput = {
      question: "How should I proceed?",
      ...(options !== undefined ? { options } : {}),
    };
    if (options === null)
      settings.save(
        {
          name: "Strict fixture",
          kind: "openai-compatible",
          model: "gpt-4.1",
          baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
          apiKey: "fixture-key",
        },
        "fixture",
      );
    const supervisor = await service.supervisor();
    const { metadata } = await supervisor.createThread();
    service.policy.setMode(metadata.id, mode);
    await supervisor.sendMessage(metadata.id, {
      content: "Ask before proceeding",
    });
    const pending = await waitFor(
      () => supervisor.getThread(metadata.id),
      (value) => Boolean(value.hostUiRequests?.length),
    );
    const request = pending.hostUiRequests![0];
    expect(request).toMatchObject({
      kind: "input",
      title: questionInput.question,
    });
    const call = pending.messages
      .flatMap((message) =>
        message.role === "assistant" && Array.isArray(message.content)
          ? message.content
          : [],
      )
      .find((part) => part.type === "toolCall" && part.name === "ask_user");
    expect(call).toMatchObject({
      id: request.toolCallId,
      arguments: questionInput,
    });
    expect(findUserQuestion(pending.messages, request.toolCallId)).toEqual({
      question: questionInput.question,
      ...(options ? { options } : {}),
    });
    if (options === null)
      expect(offeredQuestion).toMatchObject({
        function: {
          strict: true,
          parameters: { required: ["question", "options"] },
        },
      });
    expect(pending.metadata.status).toBe("running");
    expect(
      pending.messages.some((message) => message.role === "toolResult"),
    ).toBe(false);
    const routes = piRoutes(() => service);
    const respond = (value: string, id = metadata.id) =>
      routes.request(`/threads/${id}/host-ui`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response: { requestId: request.id, value } }),
      });
    expect((await respond(" \n ")).status).toBe(400);
    const other = await supervisor.createThread();
    expect((await respond(answer, other.metadata.id)).status).toBe(409);
    expect(
      (await supervisor.getThread(metadata.id)).hostUiRequests,
    ).toHaveLength(1);
    expect((await respond(answer)).status).toBe(204);
    expect((await respond(answer)).status).toBe(409);
    const completed = await waitFor(
      () => supervisor.getThread(metadata.id),
      (value) => value.metadata.status !== "running",
    );
    expect(completed.hostUiRequests ?? []).toEqual([]);
    const result = JSON.stringify({ status: "answered", answer });
    expect(
      completed.messages.find((message) => message.role === "toolResult"),
    ).toMatchObject({
      isError: false,
      content: [{ type: "text", text: result }],
    });
    expect(completed.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: result }],
    });
    expect(service.getMetrics(metadata.id)[0]).toMatchObject({
      modelCalls: 2,
      toolCalls: 1,
    });
  },
);

it("rejects stringified options before Pi coerces them and lets the model retry with a real array", async () => {
  questionInput = {
    question: "Which improvement?",
    options: ["Performance", "Accessibility", "Maintainability"],
  };
  malformedQuestionOptions = true;
  toolRounds = 2;
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await supervisor.sendMessage(metadata.id, {
    content: "Ask for the improvement direction",
  });
  const pending = await waitFor(
    () => supervisor.getThread(metadata.id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  const errors = pending.messages.filter(
    (message) => message.role === "toolResult" && message.isError,
  );
  expect(errors).toHaveLength(1);
  expect(JSON.stringify(errors)).toContain("options");
  const request = pending.hostUiRequests![0];
  expect(request.kind).toBe("input");
  const call = pending.messages
    .flatMap((message) =>
      message.role === "assistant" && Array.isArray(message.content)
        ? message.content
        : [],
    )
    .find((part) => part.type === "toolCall" && part.id === request.toolCallId);
  expect(call).toMatchObject({ arguments: questionInput });
  await supervisor.respondToHostUiRequest(metadata.id, {
    requestId: request.id,
    value: "Accessibility",
  });
  const completed = await waitFor(
    () => supervisor.getThread(metadata.id),
    (value) => value.metadata.status !== "running",
  );
  expect(JSON.stringify(completed.messages.at(-1))).toContain("Accessibility");
});

it("dismisses a question without fabricating an answer and stops a later question independently", async () => {
  questionInput = { question: "Which folder?", options: ["src", "tests"] };
  const supervisor = await service.supervisor();
  const first = await supervisor.createThread();
  await supervisor.sendMessage(first.metadata.id, { content: "Ask me" });
  const pending = await waitFor(
    () => supervisor.getThread(first.metadata.id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  await supervisor.respondToHostUiRequest(first.metadata.id, {
    requestId: pending.hostUiRequests![0].id,
    dismissed: true,
  });
  const completed = await waitFor(
    () => supervisor.getThread(first.metadata.id),
    (value) => value.metadata.status !== "running",
  );
  expect(
    completed.messages.find((message) => message.role === "toolResult"),
  ).toMatchObject({
    content: [
      {
        type: "text",
        text: JSON.stringify({ status: "dismissed", answer: null }),
      },
    ],
  });
  const second = await supervisor.createThread();
  await supervisor.sendMessage(second.metadata.id, { content: "Ask again" });
  const waiting = await waitFor(
    () => supervisor.getThread(second.metadata.id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  const requestsBeforeStop = generationRequests;
  await supervisor.cancelRun(second.metadata.id);
  const stopped = await supervisor.getThread(second.metadata.id);
  expect(stopped.hostUiRequests ?? []).toEqual([]);
  expect(stopped.metadata.status).not.toBe("running");
  expect(
    (
      await piRoutes(() => service).request(
        `/threads/${second.metadata.id}/host-ui`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            response: {
              requestId: waiting.hostUiRequests![0].id,
              value: "src",
            },
          }),
        },
      )
    ).status,
  ).toBe(409);
  expect(generationRequests).toBe(requestsBeforeStop);
});
it("cancels native approval without applying changes and keeps new chats isolated", async () => {
  const supervisor = await service.supervisor();
  const first = await supervisor.createThread();
  const second = await supervisor.createThread();
  await supervisor.sendMessage(first.metadata.id, {
    content: "write cancel.txt",
  });
  await waitFor(
    () => supervisor.getThread(first.metadata.id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  expect((await supervisor.getThread(second.metadata.id)).messages).toEqual([]);
  await supervisor.cancelRun(first.metadata.id);
  const cancelled = await supervisor.getThread(first.metadata.id);
  expect(cancelled.hostUiRequests ?? []).toEqual([]);
  expect(cancelled.metadata.status).not.toBe("running");
  expect(existsSync(join(directory, "cancel.txt"))).toBe(false);
});
it("requires both server enablement and explicit acknowledgement for full access", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  const routes = piRoutes(() => service);
  const response = await routes.request(
    `/threads/${thread.metadata.id}/execution`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "full", acknowledgeFullAccess: true }),
    },
  );
  expect(response.status).toBe(403);
  expect(service.execution(thread.metadata.id).mode).toBe("workspace");
});
it("changes permissions during generation without stopping the run and still requires full-access acknowledgement", async () => {
  await service.dispose();
  service = new PiService(settings, {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
    allowFullAccess: true,
  });
  let release!: () => void;
  firstReplyGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const host = await service.supervisor();
  const { metadata } = await host.createThread();
  const other = await host.createThread();
  service.policy.setMode(metadata.id, "read-only");
  const routes = piRoutes(() => service);
  const change = (acknowledgeFullAccess: boolean) =>
    routes.request(`/threads/${metadata.id}/execution`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "full", acknowledgeFullAccess }),
    });
  try {
    await host.sendMessage(metadata.id, { content: "write approved.txt" });
    await waitFor(
      () => host.getThread(metadata.id),
      (value) => value.metadata.status === "running" && generationRequests > 0,
    );
    expect((await change(false)).status).toBe(403);
    expect(service.execution(metadata.id).mode).toBe("read-only");
    expect((await change(true)).status).toBe(200);
    expect((await host.getThread(metadata.id)).metadata.status).toBe("running");
    expect(service.execution(other.metadata.id).mode).toBe("workspace");
    release();
    await waitFor(
      () => host.getThread(metadata.id),
      (value) => value.metadata.status === "idle",
    );
    expect(readFileSync(join(directory, "approved.txt"), "utf8")).toBe(
      "Approved code",
    );
  } finally {
    release();
    await host.cancelRun(metadata.id);
  }
});
it.each(["read-only", "full"] as const)(
  "cancels waiting file approval when switching to %s and rejects late responses",
  async (mode) => {
    if (mode === "full") {
      await service.dispose();
      service = new PiService(settings, {
        systemSkillRoot: join(directory, "system-skills"),
        globalSkillRoot: join(directory, "home-agents"),
        dataDir: join(directory, "pi"),
        workspace: join(directory, "workspace"),
        allowFullAccess: true,
      });
    }
    const host = await service.supervisor();
    const { metadata } = await host.createThread();
    await host.sendMessage(metadata.id, { content: "write approved.txt" });
    const pending = await waitFor(
      () => host.getThread(metadata.id),
      (value) => !!value.hostUiRequests?.length,
    );
    const request = pending.hostUiRequests![0]!;
    const routes = piRoutes(() => service);
    const response = await routes.request(`/threads/${metadata.id}/execution`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, acknowledgeFullAccess: mode === "full" }),
    });
    expect(response.status).toBe(200);
    const done = await waitFor(
      () => host.getThread(metadata.id),
      (value) => value.metadata.status === "idle",
    );
    expect(done.hostUiRequests ?? []).toEqual([]);
    expect(existsSync(join(directory, "approved.txt"))).toBe(false);
    expect(
      (
        await routes.request(`/threads/${metadata.id}/host-ui`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            response: { requestId: request.id, confirmed: true },
          }),
        })
      ).status,
    ).toBe(409);
  },
);
it.each(["response", "approval"] as const)(
  "switches models during a running %s without interrupting the tool or another chat",
  async (stage) => {
    let releaseReply = () => {};
    if (stage === "response")
      firstReplyGate = new Promise<void>((resolve) => {
        releaseReply = resolve;
      });
    const supervisor = await service.supervisor();
    const thread = await supervisor.createThread();
    const other = await supervisor.createThread();
    try {
      await supervisor.sendMessage(thread.metadata.id, {
        content: "write approved.txt",
      });
      const pending = await waitFor(
        () => supervisor.getThread(thread.metadata.id),
        (snapshot) =>
          stage === "response"
            ? generationRequests === 1
            : Boolean(snapshot.hostUiRequests?.length),
      );
      const request = pending.hostUiRequests?.[0];
      const routes = piRoutes(() => service);
      const response = await routes.request(
        `/threads/${thread.metadata.id}/model`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: "fixture",
            modelId: "another-model",
          }),
        },
      );
      expect(response.status).toBe(204);
      const changed = await supervisor.getThread(thread.metadata.id);
      expect(changed.metadata.status).toBe("running");
      expect(changed.metadata.config?.modelId).toBe("another-model");
      expect(
        (await supervisor.getThread(other.metadata.id)).metadata.config
          ?.modelId,
      ).toBe("test-model");
      if (request) expect(changed.hostUiRequests?.[0]?.id).toBe(request.id);
      const invalid = await routes.request(
        `/threads/${thread.metadata.id}/model`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: "fixture",
            modelId: "not-configured",
          }),
        },
      );
      expect(invalid.status).toBe(403);
      expect(
        (await supervisor.getThread(thread.metadata.id)).metadata.config
          ?.modelId,
      ).toBe("another-model");
      firstReplyGate = undefined;
      releaseReply();
      const approval = await waitFor(
        () => supervisor.getThread(thread.metadata.id),
        (value) => Boolean(value.hostUiRequests?.length),
      );
      await supervisor.respondToHostUiRequest(thread.metadata.id, {
        requestId: approval.hostUiRequests![0]!.id,
        confirmed: true,
      });
      const done = await waitFor(
        () => supervisor.getThread(thread.metadata.id),
        (value) => value.metadata.status === "idle",
      );
      expect(done.lastError).toBeUndefined();
      expect(service.getMetrics(thread.metadata.id).at(-1)).toMatchObject({
        model: "another-model",
        providerId: "fixture",
        contextWindow: 64000,
        contextInputTokens: 100,
        modelCalls: 2,
      });
      expect(readFileSync(join(directory, "approved.txt"), "utf8")).toBe(
        "Approved code",
      );
      expect(
        modelRequests
          .filter((request) => request.tools?.length)
          .map((request) => request.model),
      ).toEqual(["test-model", "another-model"]);
    } finally {
      firstReplyGate = undefined;
      releaseReply();
    }
  },
);

it.each([
  { stage: "response", level: "high" },
  { stage: "approval", level: "high" },
  { stage: "response", level: "max" },
  { stage: "approval", level: "max" },
] as const)(
  "switches thinking to $level during $stage without interrupting the run",
  async ({ stage, level }) => {
    const provider = settings.get("fixture")!;
    settings.save(
      {
        ...provider,
        modelOverrides: {
          ...provider.modelOverrides,
          "test-model": { thinkingLevels: ["off", "high", "max"] },
        },
      },
      provider.id,
    );
    let releaseReply = () => {};
    if (stage === "response")
      firstReplyGate = new Promise<void>((resolve) => {
        releaseReply = resolve;
      });
    const host = await service.supervisor();
    const thread = await host.createThread();
    const other = await host.createThread();
    const id = thread.metadata.id;
    const events: string[] = [];
    const unsubscribe = host.subscribe(id, (event) => {
      events.push(event.type);
    });
    try {
      await host.sendMessage(id, { content: "write approved.txt" });
      const pending = await waitFor(
        () => host.getThread(id),
        (value) =>
          stage === "response"
            ? generationRequests === 1
            : Boolean(value.hostUiRequests?.length),
      );
      const before = events.length;
      const response = await piRoutes(() => service).request(
        `/threads/${id}/thinking`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level }),
        },
      );
      expect(response.status).toBe(204);
      const changed = await host.getThread(id);
      expect(changed.metadata.status).toBe("running");
      expect(changed.metadata.config?.thinkingLevel).toBe(level);
      expect(changed.messages).toEqual(pending.messages);
      expect(changed.metadata.queuedMessages).toEqual(
        pending.metadata.queuedMessages,
      );
      expect(changed.hostUiRequests).toEqual(pending.hostUiRequests);
      expect(events.slice(before)).not.toContain("agent_end");
      expect(events.slice(before)).not.toContain("snapshot");
      expect(events.slice(before)).toContain("thinking_level_changed");
      expect(
        (await host.getThread(other.metadata.id)).metadata.config
          ?.thinkingLevel,
      ).toBe("off");
      const unsupported = await piRoutes(() => service).request(
        `/threads/${id}/thinking`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: "low" }),
        },
      );
      expect(unsupported.status).toBe(403);
      expect((await host.getThread(id)).metadata.config?.thinkingLevel).toBe(
        level,
      );
      firstReplyGate = undefined;
      releaseReply();
      const approval = await waitFor(
        () => host.getThread(id),
        (value) => Boolean(value.hostUiRequests?.length),
      );
      await host.respondToHostUiRequest(id, {
        requestId: approval.hostUiRequests![0]!.id,
        confirmed: true,
      });
      const done = await waitFor(
        () => host.getThread(id),
        (value) => value.metadata.status === "idle",
      );
      expect(done.lastError).toBeUndefined();
      expect(readFileSync(join(directory, "approved.txt"), "utf8")).toBe(
        "Approved code",
      );
      const requests = modelRequests.filter((request) => request.tools?.length);
      expect(requests).toHaveLength(2);
      expect(requests[0]!.reasoning_effort).toBeUndefined();
      expect(requests[1]!.reasoning_effort).toBe(level);
      await service.dispose();
      service = new PiService(settings, {
        systemSkillRoot: join(directory, "system-skills"),
        globalSkillRoot: join(directory, "home-agents"),
        dataDir: join(directory, "pi"),
        workspace: join(directory, "workspace"),
      });
      expect(
        (await (await service.supervisor()).getThread(id)).metadata.config
          ?.thinkingLevel,
      ).toBe(level);
    } finally {
      unsubscribe();
      firstReplyGate = undefined;
      releaseReply();
    }
  },
);

it("ignores a model refresh invalidated while reading the current snapshot", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  const native = (supervisor as any).hosts.get(thread.metadata.id).native;
  const getThread = native.getThread.bind(native);
  let valid = true;
  const snapshot = vi
    .spyOn(native, "getThread")
    .mockImplementationOnce(async (id) => {
      valid = false;
      return getThread(id);
    });
  try {
    await supervisor.setModel(
      thread.metadata.id,
      { provider: "fixture", modelId: "another-model" },
      () => valid,
    );
    expect(
      (await supervisor.getThread(thread.metadata.id)).metadata.config?.modelId,
    ).toBe("test-model");
  } finally {
    snapshot.mockRestore();
  }
});

it("rejects approval and retains no write, then switches per-thread model and thinking settings", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  const pending = await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  await supervisor.respondToHostUiRequest(thread.metadata.id, {
    requestId: pending.hostUiRequests![0].id,
    confirmed: false,
  });
  const finished = await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (value) => value.metadata.status !== "running",
  );
  expect(JSON.stringify(finished.messages)).toContain("Approval denied");
  expect(existsSync(join(directory, "deny.txt"))).toBe(false);
  await service.setThinking(thread.metadata.id, "high");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config
      ?.thinkingLevel,
  ).toBe("high");
  await expect(service.setThinking(thread.metadata.id, "max")).rejects.toThrow(
    "not supported",
  );
  await expect(
    service.setModel(thread.metadata.id, "fixture", "not-configured"),
  ).rejects.toThrow("not configured");
  await service.setModel(thread.metadata.id, "fixture", "another-model");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config?.modelId,
  ).toBe("another-model");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config
      ?.thinkingLevel,
  ).toBe("high");
  expect(service.thinkingLevels("fixture", "another-model")).toContain("high");
  const configured = await supervisor.getThread(thread.metadata.id);
  expect(configured.metadata.config?.modelId).toBe("another-model");
});
it("rebinds updated model capabilities before applying reasoning and clamps on a model switch", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  const provider = settings.get("fixture")!;
  settings.save(
    {
      ...provider,
      modelOverrides: {
        ...provider.modelOverrides,
        "test-model": { thinkingLevels: ["off", "low"] },
        "another-model": { thinkingLevels: ["high"] },
      },
    },
    provider.id,
  );
  await service.setThinking(thread.metadata.id, "low");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config
      ?.thinkingLevel,
  ).toBe("low");
  await expect(service.setThinking(thread.metadata.id, "high")).rejects.toThrow(
    "not supported",
  );
  await service.setModel(thread.metadata.id, "fixture", "another-model");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config
      ?.thinkingLevel,
  ).toBe("high");
  expect(service.thinkingLevels("fixture", "another-model")).toEqual(["high"]);
});
it("persists Pi's Max level when configured and keeps it out of unsupported models", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  const provider = settings.get("fixture")!;
  settings.save(
    {
      ...provider,
      modelOverrides: {
        ...provider.modelOverrides,
        "test-model": { thinkingLevels: ["off", "high", "max"] },
      },
    },
    provider.id,
  );
  expect(service.thinkingLevels("fixture", "test-model")).toContain("max");
  await service.setThinking(thread.metadata.id, "max");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config
      ?.thinkingLevel,
  ).toBe("max");
  await service.setModel(thread.metadata.id, "fixture", "another-model");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.config
      ?.thinkingLevel,
  ).toBe("high");
  await expect(service.setThinking(thread.metadata.id, "max")).rejects.toThrow(
    "not supported",
  );
});
it("imports old browser histories idempotently into native sessions", async () => {
  const legacy = {
    id: crypto.randomUUID(),
    title: "Previous browser chat",
    messages: [
      {
        id: "user-1",
        role: "user" as const,
        status: "complete" as const,
        content: [{ type: "text" as const, text: "Hello" }],
      },
      {
        id: "assistant-1",
        role: "assistant" as const,
        status: "complete" as const,
        content: [{ type: "text" as const, text: "Welcome" }],
      },
    ],
  };
  const id = await service.importConversation(legacy);
  expect(await service.importConversation(legacy)).toBe(id);
  const supervisor = await service.supervisor();
  expect(
    (await supervisor.listThreads()).filter((thread) => thread.id === id),
  ).toHaveLength(1);
  const snapshot = await supervisor.getThread(id);
  expect(snapshot.metadata.title).toBe("Previous browser chat");
  expect(snapshot.messages.map((message) => message.role)).toEqual([
    "user",
    "assistant",
  ]);
});
it("generates the title while the first visible assistant response is still pending", async () => {
  let release = () => {};
  firstReplyGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    async () => offeredTools.length,
    (count) => count > 0,
  );
  const title = service.generateTitle(thread.metadata.id);
  try {
    await waitFor(
      async () => titleRequests,
      (count) => count === 1,
    );
    expect(await title).toBe("Create a small file");
    const snapshot = await supervisor.getThread(thread.metadata.id);
    expect(snapshot.metadata.status).toBe("running");
    expect(snapshot.metadata.title).toBe("Create a small file");
    expect(
      snapshot.messages.some(
        (message) =>
          message.role === "assistant" &&
          Array.isArray(message.content) &&
          message.content.some(
            (part) => part.type === "text" || part.type === "toolCall",
          ),
      ),
    ).toBe(false);
  } finally {
    release();
  }
});

it("finishes the assistant response without waiting for a slow title request", async () => {
  let releaseReply = () => {};
  let releaseTitle = () => {};
  firstReplyGate = new Promise<void>((resolve) => {
    releaseReply = resolve;
  });
  titleReplyGate = new Promise<void>((resolve) => {
    releaseTitle = resolve;
  });
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  service.policy.setMode(thread.metadata.id, "read-only");
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    async () => offeredTools.length,
    (count) => count > 0,
  );
  let titleFinished = false;
  const title = service.generateTitle(thread.metadata.id).then((value) => {
    titleFinished = true;
    return value;
  });
  try {
    await waitFor(
      async () => titleRequests,
      (count) => count === 1,
    );
    releaseReply();
    const snapshot = await waitFor(
      () => supervisor.getThread(thread.metadata.id),
      (value) => value.metadata.status !== "running",
    );
    expect(JSON.stringify(snapshot.messages)).toContain("Finished.");
    expect(snapshot.metadata.title).toBe(thread.metadata.title);
    expect(titleFinished).toBe(false);
  } finally {
    releaseReply();
    releaseTitle();
  }
  expect(await title).toBe("Create a small file");
});

it("keeps background title generation independent of run cancellation", async () => {
  let release = () => {};
  firstReplyGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  try {
    await supervisor.sendMessage(thread.metadata.id, {
      content: "write deny.txt",
    });
    await waitFor(
      async () => offeredTools.length,
      (count) => count > 0,
    );
    const title = service.generateTitle(thread.metadata.id);
    await supervisor.cancelRun(thread.metadata.id);
    expect(await title).toBe("Create a small file");
    expect(titleRequests).toBe(1);
  } finally {
    release();
  }
});

it("deduplicates early title requests and preserves a concurrent manual rename", async () => {
  let releaseReply = () => {};
  let releaseTitle = () => {};
  firstReplyGate = new Promise<void>((resolve) => {
    releaseReply = resolve;
  });
  titleReplyGate = new Promise<void>((resolve) => {
    releaseTitle = resolve;
  });
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await supervisor.sendMessage(metadata.id, { content: "write deny.txt" });
  const titles = Promise.all([
    service.generateTitle(metadata.id),
    service.generateTitle(metadata.id),
    service.generateTitle(metadata.id),
  ]);
  try {
    await waitFor(
      async () => ({ titles: titleRequests, replies: generationRequests }),
      (counts) => counts.titles === 1 && counts.replies === 1,
    );
    await service.renameThread(metadata.id, "My manual title");
    releaseTitle();
    expect(await titles).toEqual([
      "My manual title",
      "My manual title",
      "My manual title",
    ]);
    const snapshot = await supervisor.getThread(metadata.id);
    expect(snapshot.metadata.title).toBe("My manual title");
    expect(snapshot.metadata.status).toBe("running");
    expect(titleRequests).toBe(1);
    expect(
      JSON.parse(
        readFileSync(
          join(directory, "pi", "titles", `${metadata.id}.json`),
          "utf8",
        ),
      ),
    ).toMatchObject({ source: "custom", attempts: 1 });
  } finally {
    releaseReply();
    releaseTitle();
    await titles;
  }
});

it("does not restore a deleted chat when its title and first reply were both pending", async () => {
  let releaseReply = () => {};
  let releaseTitle = () => {};
  firstReplyGate = new Promise<void>((resolve) => {
    releaseReply = resolve;
  });
  titleReplyGate = new Promise<void>((resolve) => {
    releaseTitle = resolve;
  });
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await supervisor.sendMessage(metadata.id, { content: "write deny.txt" });
  const title = service.generateTitle(metadata.id);
  try {
    await waitFor(
      async () => ({ titles: titleRequests, replies: generationRequests }),
      (counts) => counts.titles === 1 && counts.replies === 1,
    );
    await service.deleteThread(metadata.id);
    releaseTitle();
    await title;
    expect(
      (await supervisor.listThreads({ includeArchived: true })).some(
        (thread) => thread.id === metadata.id,
      ),
    ).toBe(false);
    expect(
      existsSync(join(directory, "pi", "titles", `${metadata.id}.json`)),
    ).toBe(false);
  } finally {
    releaseReply();
    releaseTitle();
    await title;
  }
});

it("aborts a pending title on shutdown without waiting for either model response", async () => {
  let releaseReply = () => {};
  let releaseTitle = () => {};
  firstReplyGate = new Promise<void>((resolve) => {
    releaseReply = resolve;
  });
  titleReplyGate = new Promise<void>((resolve) => {
    releaseTitle = resolve;
  });
  const supervisor = await service.supervisor();
  const { metadata } = await supervisor.createThread();
  await supervisor.sendMessage(metadata.id, { content: "write deny.txt" });
  const title = service.generateTitle(metadata.id);
  try {
    await waitFor(
      async () => ({ titles: titleRequests, replies: generationRequests }),
      (counts) => counts.titles === 1 && counts.replies === 1,
    );
    await service.dispose();
    expect(await title).toBe("New chat");
    expect(
      JSON.parse(
        readFileSync(
          join(directory, "pi", "titles", `${metadata.id}.json`),
          "utf8",
        ),
      ),
    ).toMatchObject({ source: "default", attempts: 1 });
  } finally {
    releaseReply();
    releaseTitle();
    await title;
  }
});

it("generates a concise title from the first query with no tools, once per chat", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  const pending = await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (value) => Boolean(value.hostUiRequests?.length),
  );
  await supervisor.respondToHostUiRequest(thread.metadata.id, {
    requestId: pending.hostUiRequests![0].id,
    confirmed: false,
  });
  await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (value) => value.metadata.status !== "running",
  );
  const titles = await Promise.all([
    service.generateTitle(thread.metadata.id),
    service.generateTitle(thread.metadata.id),
  ]);
  expect(titles).toEqual(["Create a small file", "Create a small file"]);
  expect(titleRequests).toBe(1);
  expect((await supervisor.getThread(thread.metadata.id)).metadata.title).toBe(
    "Create a small file",
  );
  expect(await service.generateTitle(thread.metadata.id)).toBe(
    "Create a small file",
  );
  expect(titleRequests).toBe(1);
});

it("retains a generic placeholder after invalid title output and retries only after cooldown", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  service.policy.setMode(thread.metadata.id, "read-only");
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (value) => value.metadata.status !== "running",
  );
  titleResponse = "not JSON";
  expect(await service.generateTitle(thread.metadata.id)).toBe("New chat");
  expect(
    (await supervisor.getThread(thread.metadata.id)).metadata.title,
  ).not.toBe("write deny.txt");
  titleResponse = '{"title":"Create a small file"}';
  expect(await service.generateTitle(thread.metadata.id)).toBe("New chat");
  expect(titleRequests).toBe(1);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 60_001);
  try {
    expect(await service.generateTitle(thread.metadata.id)).toBe(
      "Create a small file",
    );
    expect(titleRequests).toBe(2);
  } finally {
    clock.mockRestore();
  }
});

it("preserves a manual placeholder title while automatic generation is in flight and after restart", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  service.policy.setMode(thread.metadata.id, "read-only");
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (v) => v.metadata.status !== "running",
  );
  let release = () => {};
  titleReplyGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = service.generateTitle(thread.metadata.id);
  try {
    await waitFor(
      async () => titleRequests,
      (n) => n === 1,
    );
    const response = await piRoutes(() => service).request(
      `/threads/${thread.metadata.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New chat" }),
      },
    );
    expect(response.status).toBe(204);
  } finally {
    release();
  }
  expect(await pending).toBe("New chat");
  expect((await supervisor.getThread(thread.metadata.id)).metadata.title).toBe(
    "New chat",
  );
  await service.dispose();
  service = new PiService(settings, {
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
  });
  expect(await service.generateTitle(thread.metadata.id)).toBe("New chat");
  expect(titleRequests).toBe(1);
});

it("serializes a manual rename with an automatic title write already in progress", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  service.policy.setMode(thread.metadata.id, "read-only");
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (v) => v.metadata.status !== "running",
  );
  let release = () => {};
  let entered = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const writing = new Promise<void>((r) => {
    entered = r;
  });
  const original = supervisor.renameThread.bind(supervisor);
  const rename = vi
    .spyOn(supervisor, "renameThread")
    .mockImplementationOnce(async (id, title) => {
      entered();
      await gate;
      await original(id, title);
    });
  try {
    const automatic = service.generateTitle(thread.metadata.id);
    await writing;
    const manual = service.renameThread(thread.metadata.id, "New chat");
    release();
    await Promise.all([automatic, manual]);
    expect(
      (await supervisor.getThread(thread.metadata.id)).metadata.title,
    ).toBe("New chat");
    expect(await service.generateTitle(thread.metadata.id)).toBe("New chat");
    expect(titleRequests).toBe(1);
  } finally {
    release();
    rename.mockRestore();
  }
});

it("does not recreate a deleted chat or title metadata after a late model response", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  service.policy.setMode(thread.metadata.id, "read-only");
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (v) => v.metadata.status !== "running",
  );
  let release = () => {};
  titleReplyGate = new Promise<void>((r) => {
    release = r;
  });
  const pending = service.generateTitle(thread.metadata.id);
  try {
    await waitFor(
      async () => titleRequests,
      (n) => n === 1,
    );
    await service.deleteThread(thread.metadata.id);
  } finally {
    release();
  }
  await pending;
  expect(
    (await supervisor.listThreads()).some((t) => t.id === thread.metadata.id),
  ).toBe(false);
  expect(
    existsSync(join(directory, "pi", "titles", `${thread.metadata.id}.json`)),
  ).toBe(false);
});

it("persists the title retry limit and stores safe failure diagnostics", async () => {
  const supervisor = await service.supervisor();
  const thread = await supervisor.createThread();
  service.policy.setMode(thread.metadata.id, "read-only");
  await supervisor.sendMessage(thread.metadata.id, {
    content: "write deny.txt",
  });
  await waitFor(
    () => supervisor.getThread(thread.metadata.id),
    (v) => v.metadata.status !== "running",
  );
  titleResponse = "private invalid output";
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    await service.generateTitle(thread.metadata.id);
    await service.generateTitle(thread.metadata.id);
    expect(titleRequests).toBe(1);
    clock.mockReturnValue(now + 60_001);
    await service.generateTitle(thread.metadata.id);
    expect(titleRequests).toBe(2);
    await service.dispose();
    service = new PiService(settings, {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "pi"),
      workspace: join(directory, "workspace"),
    });
    clock.mockReturnValue(now + 120_002);
    await service.generateTitle(thread.metadata.id);
    expect(titleRequests).toBe(2);
    const metadata = readFileSync(
      join(directory, "pi", "titles", `${thread.metadata.id}.json`),
      "utf8",
    );
    expect(JSON.parse(metadata)).toMatchObject({
      source: "default",
      attempts: 2,
      lastAttempt: {
        outcome: "failed",
        reason: "invalid_output",
        thinkingReturned: false,
        durationMs: expect.any(Number),
      },
    });
    expect(metadata).not.toContain(titleResponse);
    expect(metadata).not.toContain("fixture-key");
  } finally {
    clock.mockRestore();
  }
});
it("cancels pending approvals before cascading project deletion and preserves source files", async () => {
  const registry = new WorkspaceRegistry(
    new SettingsStore(join(directory, "providers.json")),
    {
      systemSkillRoot: join(directory, "system-skills"),
      globalSkillRoot: join(directory, "home-agents"),
      dataDir: join(directory, "project-data"),
      workspace: join(directory, "default-project"),
    },
  );
  try {
    const folder = join(directory, "deletable-project");
    mkdirSync(folder);
    writeFileSync(join(folder, "source.ts"), "existing source");
    const project = registry.add(folder);
    const client = await registry.service(project.id).supervisor();
    const thread = await client.createThread();
    await client.sendMessage(thread.metadata.id, {
      content: "write approved.txt",
    });
    await waitFor(
      () => client.getThread(thread.metadata.id),
      (value) => Boolean(value.hostUiRequests?.length),
    );
    await registry.remove(project.id);
    expect(() => registry.service(project.id)).toThrow("not found");
    expect(existsSync(join(folder, "approved.txt"))).toBe(false);
    expect(readFileSync(join(folder, "source.ts"), "utf8")).toBe(
      "existing source",
    );
    expect(
      existsSync(join(directory, "project-data", "workspaces", project.id)),
    ).toBe(false);
  } finally {
    await registry.dispose();
  }
});

it("waits for browser data cleanup before deleting the native chat and keeps other chats intact", async () => {
  await service.dispose();
  let finish!: () => void;
  const clearBrowserData = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  service = new PiService(settings, {
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    clearBrowserData,
  });
  const client = await service.supervisor();
  const one = await client.createThread(),
    two = await client.createThread();
  const deleting = piRoutes(() => service).request(
    `/threads/${one.metadata.id}`,
    { method: "DELETE" },
  );
  await waitFor(
    async () => clearBrowserData.mock.calls.length,
    (count) => count === 1,
  );
  expect(clearBrowserData).toHaveBeenCalledWith({
    workspace: service.workspace,
    threadId: one.metadata.id,
  });
  expect((await client.getThread(one.metadata.id)).metadata.id).toBe(
    one.metadata.id,
  );
  finish();
  expect((await deleting).status).toBe(204);
  await expect(client.getThread(one.metadata.id)).rejects.toThrow();
  expect((await client.getThread(two.metadata.id)).metadata.id).toBe(
    two.metadata.id,
  );
});
it("retains the native chat after browser cleanup failure so deletion can be retried", async () => {
  await service.dispose();
  const clearBrowserData = vi
    .fn()
    .mockRejectedValueOnce(new Error("cleanup busy"))
    .mockResolvedValue(undefined);
  service = new PiService(settings, {
    dataDir: join(directory, "pi"),
    workspace: join(directory, "workspace"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    clearBrowserData,
  });
  const client = await service.supervisor();
  const thread = await client.createThread();
  const routes = piRoutes(() => service);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(
      (
        await routes.request(`/threads/${thread.metadata.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(500);
    expect((await client.getThread(thread.metadata.id)).metadata.id).toBe(
      thread.metadata.id,
    );
    expect(
      (
        await routes.request(`/threads/${thread.metadata.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    expect(clearBrowserData).toHaveBeenCalledTimes(2);
  } finally {
    log.mockRestore();
  }
});
it("cleans the registered project's browser data before deleting its private state", async () => {
  const clearBrowserData = vi
    .fn()
    .mockRejectedValueOnce(new Error("cleanup busy"))
    .mockResolvedValue(undefined);
  const registry = new WorkspaceRegistry(settings, {
    dataDir: join(directory, "registry"),
    systemSkillRoot: join(directory, "system-skills"),
    globalSkillRoot: join(directory, "home-agents"),
    clearBrowserData,
  });
  const source = join(directory, "browser-project");
  mkdirSync(source);
  writeFileSync(join(source, "code.txt"), "keep source");
  const project = registry.add(source);
  try {
    await expect(registry.remove(project.id)).rejects.toThrow("cleanup busy");
    expect(registry.list().some((entry) => entry.id === project.id)).toBe(true);
    await registry.remove(project.id);
    expect(clearBrowserData).toHaveBeenLastCalledWith({
      workspace: project.path,
    });
    expect(registry.list().some((entry) => entry.id === project.id)).toBe(
      false,
    );
    expect(readFileSync(join(source, "code.txt"), "utf8")).toBe("keep source");
  } finally {
    await registry.dispose();
  }
});

it("cleans legacy browser partitions for persisted project chats after a cold restart without recreating a missing folder", async () => {
  const dataDir = join(directory, "legacy-browser-registry");
  const options = {
    dataDir,
    globalSkillRoot: join(directory, "home-agents"),
    systemSkillRoot: join(directory, "system-skills"),
  };
  const first = new WorkspaceRegistry(settings, options);
  const source = join(directory, "legacy-browser-project");
  mkdirSync(source);
  const project = first.add(source);
  const stateDir = join(dataDir, "workspaces", project.id);
  const threadId = await first.service(project.id).importConversation({
    id: crypto.randomUUID(),
    title: "Legacy chat",
    messages: [
      {
        id: "user",
        role: "user",
        status: "complete",
        content: [{ type: "text", text: "Hello" }],
      },
      {
        id: "assistant",
        role: "assistant",
        status: "complete",
        content: [{ type: "text", text: "Saved answer" }],
      },
    ],
  });
  await first.dispose();
  rmSync(source, { recursive: true });
  const clearBrowserData = vi.fn(async () => {
    expect(existsSync(stateDir)).toBe(true);
  });
  const reopened = new WorkspaceRegistry(settings, {
    ...options,
    clearBrowserData,
  });
  try {
    await reopened.remove(project.id);
    expect(clearBrowserData.mock.calls).toEqual([
      [{ workspace: project.path, threadIds: [threadId] }],
    ]);
    expect(existsSync(source)).toBe(false);
    expect(existsSync(stateDir)).toBe(false);
  } finally {
    await reopened.dispose();
  }
});
