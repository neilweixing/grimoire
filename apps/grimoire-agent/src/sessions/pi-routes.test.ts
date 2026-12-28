import { expect, it, vi } from "vitest";
import { piRoutes } from "./pi-routes";
import type { PiService } from "./pi-service";

it("maps Agent is already processing errors to 409 Conflict with agent_busy code", async () => {
  const threadId = "11111111-1111-4111-8111-111111111111";
  const supervisor = {
    getThread: vi.fn(async () => ({
      metadata: { id: threadId, status: "running", workspacePath: "/fixture" },
      messages: [],
    })),
    sendMessage: vi.fn(async () => {
      throw new Error(
        "Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message.",
      );
    }),
  };
  const service = {
    workspace: "/fixture",
    supervisor: vi.fn(async () => supervisor),
    refreshCredentials: vi.fn(async () => {}),
    prepareIntegrations: vi.fn(async () => {}),
    locale: vi.fn(),
    rememberFirstInput: vi.fn(),
  } as unknown as PiService;
  const app = piRoutes(() => service);

  const response = await app.request(`/threads/${threadId}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "accept-language": "en",
    },
    body: JSON.stringify({ input: { content: "Hello" } }),
  });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: "agent_busy",
    error:
      "A task is already running. Wait for it to finish or queue your message.",
  });
});
