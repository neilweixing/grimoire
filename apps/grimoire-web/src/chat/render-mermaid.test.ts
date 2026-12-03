import { afterEach, expect, it, vi } from "vitest";
import mermaid from "mermaid";
import { renderMermaid } from "./render-mermaid";

vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: vi.fn() },
}));
afterEach(() => vi.resetAllMocks());

it("serializes rendering so concurrent diagrams cannot overwrite each other's theme", async () => {
  let release!: (value: { svg: string; diagramType: string }) => void;
  vi.mocked(mermaid.render)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    )
    .mockResolvedValueOnce({ svg: "dark", diagramType: "flowchart" });
  const light = renderMermaid("light", "graph TD; A-->B", "light");
  const dark = renderMermaid("dark", "graph TD; C-->D", "dark");
  await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalledOnce());
  expect(mermaid.initialize).toHaveBeenLastCalledWith(
    expect.objectContaining({
      theme: "neutral",
      securityLevel: "strict",
      suppressErrorRendering: true,
    }),
  );
  release({ svg: "light", diagramType: "flowchart" });
  expect(await light).toBe("light");
  expect(await dark).toBe("dark");
  expect(mermaid.initialize).toHaveBeenLastCalledWith(
    expect.objectContaining({
      theme: "dark",
      secure: expect.arrayContaining([
        "securityLevel",
        "dompurifyConfig",
        "themeCSS",
      ]),
    }),
  );
});
it("allows later diagrams to render after an earlier diagram fails", async () => {
  vi.mocked(mermaid.render)
    .mockRejectedValueOnce(new Error("invalid"))
    .mockResolvedValueOnce({ svg: "valid", diagramType: "flowchart" });
  await expect(renderMermaid("bad", "invalid", "light")).rejects.toThrow(
    "invalid",
  );
  await expect(renderMermaid("good", "graph TD; A-->B", "light")).resolves.toBe(
    "valid",
  );
});
