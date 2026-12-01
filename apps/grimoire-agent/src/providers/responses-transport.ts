import {
  SseDecoder,
  type ServerSentEvent,
} from "@earendil-works/pi-ai/utils/sse";

type WireObject = Record<string, unknown>;
const isObject = (value: unknown): value is WireObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const legacyChunk = (value: unknown): value is WireObject =>
  isObject(value) &&
  value.object === "chat.completion.chunk" &&
  Array.isArray(value.choices);
const gatewayError = (reason = "Unrecognized mixed records.") =>
  new Error(
    `The Responses gateway returned incompatible mixed stream records. ${reason}`,
  );

// Recover only independently verifiable legacy records. Do not repair malformed Responses JSON.
function records(event: ServerSentEvent): unknown[] {
  if (event.data === "[DONE]") return [];
  try {
    return [JSON.parse(event.data)];
  } catch {
    const parts: string[][] = [];
    for (const line of event.raw) {
      if (line.startsWith("data:"))
        parts.push([line.slice(5).replace(/^ /, "")]);
      else if (!/^(?:event|id|retry):|^:/.test(line)) parts.at(-1)?.push(line);
    }
    const parsed = parts.map((part) => {
      try {
        return JSON.parse(part[0]!);
      } catch {
        const value: unknown = JSON.parse(part.join(""));
        if (!legacyChunk(value)) throw gatewayError();
        return value;
      }
    });
    if (
      !parsed.some(legacyChunk) ||
      !parsed.every(
        (value) =>
          legacyChunk(value) ||
          (isObject(value) &&
            typeof value.type === "string" &&
            (value.type.startsWith("response.") || value.type === "error")),
      )
    )
      throw gatewayError();
    return parsed;
  }
}

type TextState = {
  original: string;
  repaired: string;
  changed: boolean;
  finished: boolean;
};

class ResponsesStreamRepair {
  private readonly text = new Map<string, TextState>();
  private readonly tools = new Map<number, number>();
  private readonly toolIds = new Set<string>();

  private key(event: WireObject, text = false) {
    if (!Number.isInteger(event.output_index)) throw gatewayError();
    if (text && !Number.isInteger(event.content_index)) throw gatewayError();
    return `${event.output_index}:${text ? event.content_index : "arguments"}`;
  }
  private state(key: string, initial = "") {
    let value = this.text.get(key);
    if (!value) {
      value = {
        original: initial,
        repaired: initial,
        changed: false,
        finished: false,
      };
      this.text.set(key, value);
    }
    return value;
  }
  private complete(key: string, value: unknown, finished = false): unknown {
    const state = this.text.get(key);
    if (!state?.changed) return value;
    // Some gateways omit the leaked delta from their completed item as well.
    // Accept either exact version; an unrelated final value is not safe to guess.
    if (value !== state.original && value !== state.repaired)
      throw gatewayError("Completed content differs from its streamed deltas.");
    state.finished ||= finished;
    return state.repaired;
  }
  private native(event: WireObject): WireObject {
    if (event.type === "response.output_item.added" && isObject(event.item)) {
      if (
        event.item.type === "function_call" &&
        typeof event.item.id === "string"
      ) {
        if (!this.toolIds.has(event.item.id)) {
          this.tools.set(event.output_index as number, this.toolIds.size);
          this.toolIds.add(event.item.id);
          const key = this.key(event);
          const previous = this.text.get(key);
          if (previous?.changed && !previous.finished)
            throw gatewayError("A gateway reused an unfinished tool item.");
          // Completed gateway items can reuse an output index for the next call.
          this.text.delete(key);
        }
        this.state(
          this.key(event),
          typeof event.item.arguments === "string" ? event.item.arguments : "",
        );
      }
    } else if (
      event.type === "response.function_call_arguments.delta" ||
      event.type === "response.output_text.delta"
    ) {
      if (typeof event.delta !== "string") throw gatewayError();
      const state = this.state(
        this.key(event, event.type === "response.output_text.delta"),
      );
      state.original += event.delta;
      state.repaired += event.delta;
    } else if (event.type === "response.function_call_arguments.done") {
      return {
        ...event,
        arguments: this.complete(this.key(event), event.arguments),
      };
    } else if (event.type === "response.output_text.done") {
      return {
        ...event,
        text: this.complete(this.key(event, true), event.text),
      };
    } else if (
      event.type === "response.output_item.done" &&
      isObject(event.item)
    ) {
      const item = event.item;
      if (item.type === "function_call") {
        return {
          ...event,
          item: {
            ...item,
            arguments: this.complete(this.key(event), item.arguments, true),
          },
        };
      }
      if (item.type === "message" && Array.isArray(item.content)) {
        return {
          ...event,
          item: {
            ...item,
            content: item.content.map((part, content_index) =>
              isObject(part) && part.type === "output_text"
                ? {
                    ...part,
                    text: this.complete(
                      this.key({ ...event, content_index }, true),
                      part.text,
                      true,
                    ),
                  }
                : part,
            ),
          },
        };
      }
    } else if (
      event.type === "response.completed" ||
      event.type === "response.incomplete"
    ) {
      if (
        [...this.text.values()].some(
          (state) => state.changed && !state.finished,
        )
      )
        throw gatewayError();
    }
    return event;
  }
  private legacy(chunk: WireObject, next: unknown): WireObject | undefined {
    const choices = chunk.choices as unknown[];
    if (
      choices.length !== 1 ||
      !isObject(choices[0]) ||
      choices[0].index !== 0 ||
      !isObject(choices[0].delta)
    )
      throw gatewayError();
    const delta = choices[0].delta;
    if (!Object.keys(delta).length) return;
    if (!isObject(next))
      throw gatewayError("A leaked chunk has no adjacent Responses event.");
    if ("reasoning_content" in delta) {
      if (
        Object.keys(delta).length !== 1 ||
        typeof delta.reasoning_content !== "string" ||
        next.type !== "response.reasoning_summary_text.delta" ||
        !Number.isInteger(next.output_index) ||
        !Number.isInteger(next.summary_index) ||
        typeof next.delta !== "string"
      )
        throw gatewayError(
          "A leaked reasoning delta has no matching summary event.",
        );
      // Reasoning stays in its own channel. This gateway can omit it from final items.
      return { ...next, delta: delta.reasoning_content };
    }
    let missing: unknown;
    if (
      next.type === "response.function_call_arguments.delta" &&
      Array.isArray(delta.tool_calls) &&
      delta.tool_calls.length === 1
    ) {
      const tool = delta.tool_calls[0];
      if (
        !isObject(tool) ||
        !isObject(tool.function) ||
        tool.index !== this.tools.get(next.output_index as number)
      )
        throw gatewayError();
      missing = tool.function.arguments;
    } else if (next.type === "response.output_text.delta") {
      missing = delta.content;
    }
    if (typeof missing !== "string")
      throw gatewayError(
        "A leaked delta cannot be matched to the adjacent Responses item.",
      );
    const state = this.state(
      this.key(next, next.type === "response.output_text.delta"),
    );
    state.repaired += missing;
    state.changed = true;
    return { ...next, delta: missing };
  }
  encode(event: ServerSentEvent): string {
    const values = records(event);
    if (!values.length) return event.raw.join("\n") + "\n\n";
    const result: WireObject[] = [];
    values.forEach((value, index) => {
      if (!isObject(value)) throw gatewayError();
      if (legacyChunk(value)) {
        const repaired = this.legacy(value, values[index + 1]);
        if (repaired) result.push(repaired);
      } else result.push(this.native(value));
    });
    return result.map((value) => `data: ${JSON.stringify(value)}\n\n`).join("");
  }
}

/** Keep Pi's Responses adapter, with a narrow repair for mixed gateway SSE records. */
export function createResponsesFetch(
  fetcher: typeof fetch = globalThis.fetch,
): typeof fetch {
  return async (input, init) => {
    const response = await fetcher(input, init);
    if (
      !response.ok ||
      !response.body ||
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("text/event-stream")
    )
      return response;
    const decoder = new SseDecoder();
    const repair = new ResponsesStreamRepair();
    const encoder = new TextEncoder();
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          for (const event of decoder.push(chunk))
            controller.enqueue(encoder.encode(repair.encode(event)));
        },
        flush(controller) {
          for (const event of decoder.end())
            controller.enqueue(encoder.encode(repair.encode(event)));
        },
      }),
    );
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
