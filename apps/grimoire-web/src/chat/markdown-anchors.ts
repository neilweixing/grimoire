import type { Root, RootContent, Element } from "hast";

/** Keep links and accessible references aligned with IDs prefixed by sanitization. */
export function rehypeMarkdownAnchors() {
  return (tree: Root) => {
    const elements: Element[] = [];
    const visit = (node: Root | RootContent) => {
      if (node.type === "element") elements.push(node);
      if ("children" in node) node.children.forEach(visit);
    };
    visit(tree);
    const ids = new Set(
      elements
        .map((node) => node.properties.id)
        .filter((id) => typeof id === "string"),
    );
    const target = (id: string) =>
      ids.has(`user-content-${id}`) ? `user-content-${id}` : id;
    for (const node of elements) {
      const href = node.properties.href;
      if (typeof href === "string" && href.startsWith("#"))
        node.properties.href = `#${target(href.slice(1))}`;
      for (const property of ["ariaDescribedBy", "ariaLabelledBy"]) {
        const value = node.properties[property];
        if (Array.isArray(value))
          node.properties[property] = value.map((id) => target(String(id)));
        else if (typeof value === "string")
          node.properties[property] = value.split(/\s+/).map(target).join(" ");
      }
    }
  };
}
