// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useManualCompaction } from "./use-manual-compaction";

it.each(["done", "stopped", "error"])(
  "waits for the original request after Stop and reports %s",
  async (outcome) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const root = createRoot(document.createElement("div"));
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const fetcher = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    let command!: ReturnType<typeof useManualCompaction>;
    function Fixture() {
      command = useManualCompaction("workspace", "chat", false);
      return null;
    }
    try {
      await act(async () => root.render(<Fixture />));
      await act(async () => command.start());
      await act(async () => command.stop());
      expect(command.status?.state).toBe("stopping");
      expect(command.compacting).toBe(true);
      await act(async () =>
        finish(
          outcome === "done"
            ? new Response(null, { status: 204 })
            : Response.json(
                {
                  code: outcome === "stopped" ? "aborted" : "compactionBusy",
                  error: "fixture",
                },
                { status: 409 },
              ),
        ),
      );
      expect(command.status?.state).toBe(outcome);
      expect(command.compacting).toBe(false);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("keeps stopping state and clears errors when an external compaction ends", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response("failed", { status: 500 }));
  vi.stubGlobal("fetch", fetcher);
  let command!: ReturnType<typeof useManualCompaction>;
  function Fixture({ active }: { active: boolean }) {
    command = useManualCompaction("workspace", "chat", active);
    return null;
  }
  try {
    await act(async () => root.render(<Fixture active={true} />));
    await act(async () => command.stop());
    expect(command.status?.state).toBe("stopping");
    expect(command.compacting).toBe(true);
    await act(async () => root.render(<Fixture active={false} />));
    expect(command.status).toBeUndefined();
    expect(command.compacting).toBe(false);

    await act(async () => root.render(<Fixture active={true} />));
    await act(async () => command.stop());
    expect(command.status?.state).toBe("error");
    expect(command.status?.stopFailed).toBe(true);
    await act(async () => root.render(<Fixture active={false} />));
    expect(command.status).toBeUndefined();
    expect(command.compacting).toBe(false);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
