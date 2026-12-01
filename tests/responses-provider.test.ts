import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { createGrimoireAgent } from "../apps/grimoire-agent/src/providers/agent";
import { createResponsesFetch } from "../apps/grimoire-agent/src/providers/responses-transport";

const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;

it.each([true, false])(
  "continues the Responses tool loop without losing leaked argument or text deltas (gateway final includes them: %s)",
  async (includesLegacy) => {
    const requests: { path?: string; body: any }[] = [];
    const finalText =
      'Verified 中文 text, including a literal "chat.completion.chunk" example.';
    const server = createServer(async (request, response) => {
      let payload = "";
      for await (const chunk of request) payload += chunk;
      const body = JSON.parse(payload);
      requests.push({ path: request.url, body });
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      if (requests.length === 1) {
        const item = {
          type: "function_call",
          id: "fc_1",
          call_id: "call_1",
          name: "inspect_dataset",
          arguments: "",
        };
        response.write(
          event({ type: "response.output_item.added", output_index: 0, item }),
        );
        response.write(
          event({
            type: "response.function_call_arguments.delta",
            output_index: 0,
            delta: '{"dataset":"or',
          }),
        );
        // The gateway leaks a legacy record with a physical newline, and omits its SSE separator.
        response.write(
          'data: {"object":"chat.completion.ch\nunk","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"de"}}]}}]}\n',
        );
        response.write(
          event({
            type: "response.function_call_arguments.delta",
            output_index: 0,
            delta: 'rs"}',
          }),
        );
        const completed = {
          ...item,
          arguments: includesLegacy
            ? '{"dataset":"orders"}'
            : '{"dataset":"orrs"}',
          status: "completed",
        };
        response.write(
          event({
            type: "response.output_item.done",
            output_index: 0,
            item: completed,
          }),
        );
        // This gateway reuses output_index after a completed tool, as seen in real streams.
        const second = { ...item, id: "fc_2", call_id: "call_2" };
        response.write(
          event({
            type: "response.output_item.added",
            output_index: 0,
            item: second,
          }),
        );
        response.write(
          event({
            type: "response.function_call_arguments.delta",
            output_index: 0,
            delta: '{"dataset":"cus',
          }),
        );
        response.write(
          'data: {"object":"chat.completion.ch\nunk","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"t"}}]}}]}\n',
        );
        response.write(
          event({
            type: "response.function_call_arguments.delta",
            output_index: 0,
            delta: 'omers"}',
          }),
        );
        const secondCompleted = {
          ...second,
          arguments: includesLegacy
            ? '{"dataset":"customers"}'
            : '{"dataset":"cusomers"}',
          status: "completed",
        };
        response.write(
          event({
            type: "response.output_item.done",
            output_index: 0,
            item: secondCompleted,
          }),
        );
        response.end(
          event({
            type: "response.completed",
            response: {
              id: "resp_1",
              status: "completed",
              output: [completed],
            },
          }),
        );
      } else {
        const item = {
          id: "msg_2",
          type: "message",
          role: "assistant",
          content: [],
        };
        response.write(
          event({ type: "response.output_item.added", output_index: 0, item }),
        );
        response.write(
          event({
            type: "response.output_text.delta",
            output_index: 0,
            content_index: 0,
            delta: "Verified ",
          }),
        );
        response.write(
          'data: {"object":"chat.completion.ch\nunk","choices":[{"index":0,"delta":{"content":"中文 text, "}}]}\n',
        );
        response.write(
          event({
            type: "response.output_text.delta",
            output_index: 0,
            content_index: 0,
            delta: 'including a literal "chat.completion.chunk" example.',
          }),
        );
        const completed = {
          ...item,
          content: [
            {
              type: "output_text",
              text: includesLegacy
                ? finalText
                : finalText.replace("中文 text, ", ""),
              annotations: [],
            },
          ],
          status: "completed",
        };
        response.write(
          event({
            type: "response.output_item.done",
            output_index: 0,
            item: completed,
          }),
        );
        response.end(
          event({
            type: "response.completed",
            response: {
              id: "resp_2",
              status: "completed",
              output: [completed],
            },
          }),
        );
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const agent = createGrimoireAgent({
        id: "responses-fixture",
        name: "Responses",
        kind: "openai",
        model: "test-model",
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        apiKey: "fixture-key",
      });
      await agent.prompt("Inspect orders and report the result.");
      expect(agent.state.messages.at(-1)).toMatchObject({
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: finalText }],
      });
      expect(requests).toHaveLength(2);
      expect(
        requests.every(
          (request) =>
            request.path === "/v1/responses" && request.body.stream === true,
        ),
      ).toBe(true);
      expect(
        agent.state.messages.find((message) => message.role === "toolResult"),
      ).toMatchObject({ toolName: "inspect_dataset", isError: false });
      expect(
        requests[1].body.input.some(
          (item: any) => item.type === "function_call_output",
        ),
      ).toBe(true);
      const call = agent.state.messages
        .flatMap((message) =>
          message.role === "assistant" ? message.content : [],
        )
        .find((part) => part.type === "toolCall");
      expect(call).toMatchObject({ arguments: { dataset: "orders" } });
      expect(
        agent.state.messages
          .flatMap((message) =>
            message.role === "assistant" ? message.content : [],
          )
          .filter((part) => part.type === "toolCall")
          .map((part) => part.arguments),
      ).toEqual([{ dataset: "orders" }, { dataset: "customers" }]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

function streamResponse(raw: string) {
  const bytes = new TextEncoder().encode(raw);
  let index = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index === bytes.length) controller.close();
        else controller.enqueue(bytes.slice(index, ++index));
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "Content-Length": String(bytes.length),
      },
    },
  );
}

it("recovers leaked reasoning only into the adjacent Responses summary event", async () => {
  const summary = {
    type: "response.reasoning_summary_text.delta",
    output_index: 0,
    item_id: "msg_1",
    summary_index: 0,
    delta: "after",
  };
  // The real gateway emits reasoning for a message item and omits it from final content.
  const source =
    event({
      type: "response.output_item.added",
      output_index: 0,
      item: { id: "msg_1", type: "message", role: "assistant", content: [] },
    }) +
    event({ ...summary, delta: "before" }) +
    'data: {"object":"chat.completion.ch\nunk","choices":[{"index":0,"delta":{"reasoning_content":"..."}}]}\n' +
    event(summary) +
    event({
      type: "response.output_text.delta",
      output_index: 0,
      content_index: 0,
      delta: "Visible answer",
    }) +
    event({
      type: "response.output_item.done",
      output_index: 0,
      item: {
        id: "msg_1",
        type: "message",
        content: [{ type: "output_text", text: "Visible answer" }],
      },
    }) +
    event({ type: "response.completed", response: { status: "completed" } });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(streamResponse(source));
  const response = await createResponsesFetch(fetcher)(
    "http://fixture/responses",
  );
  const values = (await response.text())
    .trim()
    .split("\n\n")
    .map((value) => JSON.parse(value.slice(6)));
  expect(values.filter((value) => value.type === summary.type)).toEqual([
    { ...summary, delta: "before" },
    { ...summary, delta: "..." },
    summary,
  ]);
  expect(
    values.find((value) => value.type === "response.output_item.done").item
      .content,
  ).toEqual([{ type: "output_text", text: "Visible answer" }]);
  expect(
    values.filter((value) => value.type === "response.output_text.delta"),
  ).toEqual([
    {
      type: "response.output_text.delta",
      output_index: 0,
      content_index: 0,
      delta: "Visible answer",
    },
  ]);
});

it.each([
  {
    delta: { reasoning_content: "private" },
    next: {
      type: "response.output_text.delta",
      output_index: 0,
      content_index: 0,
      delta: "answer",
    },
  },
  {
    delta: { reasoning_content: "private" },
    next: {
      type: "response.function_call_arguments.delta",
      output_index: 0,
      delta: "{}",
    },
  },
  {
    delta: { reasoning_content: "private", content: "answer" },
    next: {
      type: "response.reasoning_summary_text.delta",
      output_index: 0,
      summary_index: 0,
      delta: "thought",
    },
  },
  {
    delta: { reasoning_content: "private" },
    next: {
      type: "response.reasoning_summary_text.delta",
      output_index: 0,
      summary_index: "0",
      delta: "thought",
    },
  },
  {
    delta: { reasoning_content: 42 },
    next: {
      type: "response.reasoning_summary_text.delta",
      output_index: 0,
      summary_index: 0,
      delta: "thought",
    },
  },
])(
  "rejects ambiguous or mismatched leaked reasoning: %j",
  async ({ delta, next }) => {
    const raw =
      event({
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta }],
      }).trimEnd() +
      "\n" +
      event(next);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(streamResponse(raw));
    const response = await createResponsesFetch(fetcher)(
      "http://fixture/responses",
    );
    await expect(response.text()).rejects.toThrow(
      "incompatible mixed stream records",
    );
  },
);

it("preserves valid multiline JSON, CRLF framing, Unicode split across bytes, errors, and request options", async () => {
  const source =
    'event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta",\r\ndata: "output_index":0,"content_index":0,"delta":"中文\\n第二行"}\r\n\r\ndata: {"type":"error","code":"test_error","message":"Upstream failed"}\r\n\r\ndata: [DONE]\r\n\r\n';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(streamResponse(source));
  const signal = new AbortController().signal;
  const init = {
    method: "POST",
    headers: { authorization: "Bearer fixture" },
    signal,
  };
  const response = await createResponsesFetch(fetcher)(
    "http://fixture/v1/responses",
    init,
  );
  const raw = await response.text();
  expect(raw).toContain('"delta":"中文\\n第二行"');
  expect(raw).toContain('"type":"error"');
  expect(raw).toContain("data: [DONE]");
  expect(response.headers.has("content-length")).toBe(false);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "http://fixture/v1/responses",
    init,
  );
});

it.each([
  'data: {"type":"response.output_text.delta","delta":broken}\n\n',
  'data: {"object":"something-else"}\ndata: {"type":"response.output_text.delta","delta":"text"}\n\n',
  'data: {"object":"chat.completion.ch\nunk","choices":[{"index":0,"delta":{"content":"missing"}}]}\ndata: {"type":"response.output_text.delta","output_index":0,"content_index":0,"delta":"text"}\n\n' +
    event({
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        content: [{ type: "output_text", text: "unrelated final text" }],
      },
    }),
  'data: {"object":"chat.completion.ch\nunk","choices":[{"index":0,"delta":{"content":"missing"}}]}\ndata: {"type":"response.output_text.delta","output_index":0,"content_index":0,"delta":"text"}\n\n' +
    event({
      type: "response.completed",
      response: { status: "completed", output: [] },
    }),
])("refuses unrecoverable or unverified gateway content", async (raw) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(streamResponse(raw));
  const response = await createResponsesFetch(fetcher)(
    "http://fixture/responses",
  );
  await expect(response.text()).rejects.toThrow();
});

it("leaves HTTP errors and non-streaming responses untouched", async () => {
  for (const original of [
    Response.json({ error: { message: "Rate limited" } }, { status: 429 }),
    Response.json({ id: "resp" }),
  ]) {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(original);
    expect(
      await createResponsesFetch(fetcher)("http://fixture/responses"),
    ).toBe(original);
  }
});

it("propagates cancellation to the provider response body", async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(
          event({ type: "response.created", response: { id: "resp" } }),
        ),
      );
    },
    cancel,
  });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(body, { headers: { "content-type": "text/event-stream" } }),
    );
  const response = await createResponsesFetch(fetcher)(
    "http://fixture/responses",
  );
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
});
