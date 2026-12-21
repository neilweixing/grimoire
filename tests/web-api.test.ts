import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../apps/grimoire-web/src/shared/api/api";

afterEach(() => vi.unstubAllGlobals());

describe("web API response handling", () => {
  it("accepts an empty successful DELETE response and preserves the workspace header", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await expect(
      api<void>("/pi/threads/test", {
        method: "DELETE",
        headers: { "X-Grimoire-Workspace": "project-b" },
      }),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      "/api/pi/threads/test",
      expect.objectContaining({
        method: "DELETE",
        headers: expect.objectContaining({
          "X-Grimoire-Workspace": "project-b",
        }),
      }),
    );
  });
  it("retains JSON payloads for ordinary successful responses", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "zh-CN" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ id: "thread" })),
    );
    await expect(api("/pi/threads/test")).resolves.toEqual({ id: "thread" });
  });
  it("keeps a rejected deletion as an actionable error", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "Could not delete" }, { status: 409 }),
        ),
    );
    await expect(api("/pi/threads/test", { method: "DELETE" })).rejects.toThrow(
      "Could not delete",
    );
  });
  it("reports a readable error for non-JSON failure bodies", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html><body>Bad gateway</body></html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        }),
      ),
    );
    await expect(api("/providers")).rejects.toThrow(
      "<html><body>Bad gateway</body></html>",
    );
  });
  it("reports a readable error for malformed JSON responses", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("{not json", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(api("/providers")).rejects.toThrow(
      "Invalid JSON response from the Agent (200).",
    );
  });
  it("treats an empty successful response as undefined", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(api("/providers")).resolves.toBeUndefined();
  });

  it("rejects a non-JSON successful body instead of returning undefined", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html>proxy page</html>", {
          status: 200,
          headers: { "Content-Type": "Text/HTML" },
        }),
      ),
    );
    await expect(api("/providers")).rejects.toThrow("proxy page");
  });
  it("parses case-insensitive JSON content types", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "Application/JSON; charset=utf-8" },
        }),
      ),
    );
    await expect(api("/providers")).resolves.toEqual({ ok: true });
  });
});
