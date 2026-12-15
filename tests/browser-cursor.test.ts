import { createRequire } from "node:module";
import { Window } from "happy-dom";
import { afterEach, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  createBrowserAutomation,
} = require("../apps/grimoire-desktop/src/browser/browser-tools.cjs");
let window: Window;

afterEach(async () => {
  await window?.happyDOM.close();
  vi.restoreAllMocks();
});

function createPage() {
  window = new Window({ url: "https://example.com/" });
  const button = window.document.createElement("button");
  button.textContent = "Target";
  window.document.body.appendChild(button);
  let x = 40;
  vi.spyOn(button, "getBoundingClientRect").mockImplementation(
    () => new window.DOMRect(x, 20, 40, 30),
  );
  vi.spyOn(window.document, "elementFromPoint").mockReturnValue(button);
  const attachShadow = vi.spyOn(window.HTMLElement.prototype, "attachShadow");
  const animate = vi.fn(() => ({
    onfinish: undefined as (() => void) | undefined,
    oncancel: undefined as (() => void) | undefined,
  }));
  Object.defineProperty(window.Element.prototype, "animate", {
    configurable: true,
    value: animate,
  });
  const view = {
    getVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => window.location.href,
      debugger: {
        isAttached: () => true,
        sendCommand: vi.fn().mockResolvedValue({}),
      },
      executeJavaScriptInIsolatedWorld: async (
        _world: number,
        scripts: { code: string }[],
      ) => window.eval(scripts[0]!.code),
    },
  };
  const controller = createBrowserAutomation({
    getView: () => view,
    navigate: vi.fn(),
    show: vi.fn(),
  });
  const binding = { workspace: "/project", threadId: "one" };
  controller.bind(binding);
  const act = async (tool: string, left = 40) => {
    x = left;
    const snapshot = await controller.execute({
      ...binding,
      tool: "browser_snapshot",
      args: {},
    });
    await controller.execute({
      ...binding,
      tool,
      args: {
        url: snapshot.url,
        snapshotId: snapshot.snapshotId,
        ref: snapshot.elements[0].ref,
        label: snapshot.elements[0].label,
      },
    });
  };
  return { act, attachShadow, animate };
}

it("reuses the closed shadow cursor when moving to another target", async () => {
  const { act, attachShadow } = createPage();
  await act("browser_hover");
  const shadow = attachShadow.mock.results[0]!.value;
  const host = shadow.host;
  const cursor = shadow.firstElementChild;
  const firstPosition = cursor.style.transform;
  expect(host.shadowRoot).toBeNull();

  await act("browser_hover", 180);
  expect(attachShadow).toHaveBeenCalledTimes(1);
  expect(host.isConnected).toBe(true);
  expect(shadow.firstElementChild).toBe(cursor);
  expect(cursor.style.transform).not.toBe(firstPosition);
});

it("renders the click ripple inside the shadow tree and removes it after animation", async () => {
  const { act, attachShadow, animate } = createPage();
  await act("browser_click");
  const shadow = attachShadow.mock.results[0]!.value;
  const ripple = shadow.children[1];
  expect(ripple).toBeDefined();
  expect(ripple.isConnected).toBe(true);
  const animation = animate.mock.results[0]!.value;
  expect(animation.onfinish).toBeTypeOf("function");
  animation.onfinish!();
  expect(ripple.isConnected).toBe(false);
});
