let pending: Promise<unknown> = Promise.resolve();

/** Mermaid's global configuration must stay stable until each render finishes. */
export function renderMermaid(
  id: string,
  code: string,
  appearance: "light" | "dark",
) {
  const result = pending.then(async () => {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: appearance === "dark" ? "dark" : "neutral",
      fontFamily: "system-ui, sans-serif",
      secure: [
        "secure",
        "securityLevel",
        "startOnLoad",
        "maxTextSize",
        "suppressErrorRendering",
        "maxEdges",
        "dompurifyConfig",
        "theme",
        "themeCSS",
        "themeVariables",
      ],
    });
    const { svg } = await mermaid.render(id, code);
    return svg;
  });
  pending = result.catch(() => {});
  return result;
}
