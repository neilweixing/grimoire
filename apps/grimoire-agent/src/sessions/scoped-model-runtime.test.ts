import { expect, it, vi } from "vitest";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { registerSessionResourceCleanup } from "@earendil-works/pi-ai/session-resources";
import { scopeModelRuntime } from "./scoped-model-runtime";

it("shares credentials and catalogs while isolating resources across all stream entry points", async () => {
  const result = vi.fn().mockResolvedValue("response");
  const stream = vi.fn(
    (
      _model: unknown,
      _context: unknown,
      _options?: { sessionId?: string },
    ) => ({ result }),
  );
  const shared = {
    model: { id: "first" },
    getModel() {
      return this.model;
    },
    checkAuth: vi.fn().mockResolvedValue({ apiKey: "fixture" }),
    stream,
    streamSimple: stream,
  };
  const first = scopeModelRuntime(shared as unknown as ModelRuntime);
  const second = scopeModelRuntime(shared as unknown as ModelRuntime);
  const model = {} as Parameters<ModelRuntime["streamSimple"]>[0];
  const context = {} as Parameters<ModelRuntime["streamSimple"]>[1];
  const options = { sessionId: "chat", headers: { test: "retained" } };
  const cleaned: string[] = [];
  const unregister = registerSessionResourceCleanup((id) => {
    if (id) cleaned.push(id);
  });
  try {
    first.runtime!.streamSimple(model, context, options);
    first.runtime!.stream(model, context, options);
    await first.runtime!.completeSimple(model, context, options);
    await first.runtime!.complete(model, context, options);
    second.runtime!.streamSimple(model, context, options);
    const ids = stream.mock.calls.map((args) => args[2]!.sessionId!);
    expect(ids.slice(0, 4)).toEqual(Array(4).fill(ids[0]));
    expect(ids[0]).not.toBe("chat");
    expect(ids[4]).not.toBe(ids[0]);
    expect(stream.mock.calls[0]?.[2]).toEqual({
      ...options,
      sessionId: ids[0],
    });
    expect(options.sessionId).toBe("chat");
    shared.model = { id: "updated" };
    expect(first.runtime!.getModel("provider", "model")).toBe(shared.model);
    await second.runtime!.checkAuth("provider");
    expect(shared.checkAuth).toHaveBeenCalledWith("provider");
    first.dispose();
    expect(cleaned).toEqual([ids[0]]);
    second.dispose();
    expect(cleaned).toEqual([ids[0], ids[4]]);
  } finally {
    unregister();
    first.dispose();
    second.dispose();
  }
});
