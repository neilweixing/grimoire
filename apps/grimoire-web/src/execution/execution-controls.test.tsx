// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExecutionControls } from "./execution-controls";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  refresh: vi.fn(),
  preferences: { defaultPermissionMode: "read-only" },
  metadata: { id: "__new__" },
  status: "idle",
}));
vi.mock("@assistant-ui/react-pi", () => ({
  usePiRuntimeExtras: () => ({
    metadata: mocks.metadata,
    status: mocks.status,
    refresh: mocks.refresh,
  }),
}));
vi.mock("../workspaces/api", () => ({ workspaceApi: mocks.api }));
vi.mock("../settings/preferences", () => ({
  useUserPreferences: () => ({ preferences: mocks.preferences }),
}));
vi.mock("../i18n/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const ensureThread = vi.fn(async () => "new-chat");
const execution = (mode = "read-only", fullAccessAvailable = true) => ({
  mode,
  workspace: "/project",
  executor: "sandbox",
  shellAvailable: true,
  fullAccessAvailable,
});
const render = () =>
  act(async () =>
    root.render(<ExecutionControls ensureThread={ensureThread} />),
  );
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.preferences.defaultPermissionMode = "read-only";
  mocks.metadata.id = "__new__";
  mocks.status = "idle";
  mocks.api.mockReset().mockResolvedValue(execution());
  mocks.refresh.mockReset();
  ensureThread.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("refreshes a draft when its default changes while retaining a saved chat's mode", async () => {
  await render();
  expect(container.querySelector(".execution-label")?.textContent).toBe(
    "permissionReadOnly",
  );
  mocks.preferences.defaultPermissionMode = "workspace";
  mocks.api.mockResolvedValue(execution("workspace"));
  await render();
  expect(container.querySelector(".execution-label")?.textContent).toBe(
    "permissionWorkspace",
  );
  mocks.metadata.id = "saved-chat";
  mocks.api.mockResolvedValue(execution("read-only"));
  await render();
  expect(mocks.api).toHaveBeenLastCalledWith(
    "default",
    "/pi/threads/saved-chat/execution",
    expect.anything(),
  );
  expect(container.querySelector(".execution-label")?.textContent).toBe(
    "permissionReadOnly",
  );
});

it("uses default full access for new chats without opening a confirmation", async () => {
  mocks.preferences.defaultPermissionMode = "full";
  mocks.api.mockResolvedValue(execution("full"));
  await render();
  expect(container.querySelector<HTMLDialogElement>("dialog")?.open).toBe(
    false,
  );
  expect(container.querySelector(".execution-label")?.textContent).toBe(
    "permissionFull",
  );
  expect(ensureThread).not.toHaveBeenCalled();
  expect(mocks.api.mock.calls.every((call) => !call[2]?.method)).toBe(true);
  mocks.metadata.id = "__another-new__";
  await render();
  expect(container.querySelector<HTMLDialogElement>("dialog")?.open).toBe(
    false,
  );
});

it.each(["idle", "running"])(
  "requires confirmation for full access while %s",
  async (status) => {
    mocks.status = status;
    mocks.api.mockImplementation(async (_workspace, _path, options) =>
      execution(options?.method === "PUT" ? "full" : "workspace"),
    );
    await render();
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".execution-mode")!.click(),
    );
    await act(async () =>
      container
        .querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')[2]!
        .click(),
    );
    expect(container.querySelector<HTMLDialogElement>("dialog")?.open).toBe(
      true,
    );
    expect(ensureThread).not.toHaveBeenCalled();
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(".confirm-dialog .primary-button")!
        .click(),
    );
    expect(ensureThread).toHaveBeenCalledOnce();
    expect(mocks.api).toHaveBeenCalledWith(
      "default",
      "/pi/threads/new-chat/execution",
      {
        method: "PUT",
        body: JSON.stringify({ mode: "full", acknowledgeFullAccess: true }),
      },
    );
    expect(container.querySelector<HTMLDialogElement>("dialog")?.open).toBe(
      false,
    );
  },
);

it("switches permissions while running and explains when they apply", async () => {
  mocks.status = "running";
  mocks.metadata.id = "saved-chat";
  ensureThread.mockResolvedValueOnce("saved-chat");
  let mode = "read-only";
  mocks.api.mockImplementation(async (_workspace, _path, options) => {
    if (options?.method === "PUT") mode = JSON.parse(options.body).mode;
    return execution(mode);
  });
  await render();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".execution-mode")!.click(),
  );
  expect(container.querySelector('[role="menu"]')?.textContent).toContain(
    "permissionChangeHint",
  );
  const option = container.querySelectorAll<HTMLButtonElement>(
    '[role="menuitemradio"]',
  )[1]!;
  expect(option.disabled).toBe(false);
  await act(async () => option.click());
  expect(mocks.api).toHaveBeenCalledWith(
    "default",
    "/pi/threads/saved-chat/execution",
    {
      method: "PUT",
      body: JSON.stringify({ mode: "workspace", acknowledgeFullAccess: false }),
    },
  );
  expect(container.querySelector(".execution-label")?.textContent).toBe(
    "permissionWorkspace",
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".execution-mode")!.click(),
  );
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  expect(container.querySelector('[role="menu"]')).toBeNull();
});

it("keeps full access disabled when the server does not enable it", async () => {
  mocks.preferences.defaultPermissionMode = "full";
  mocks.api.mockResolvedValue(execution("workspace", false));
  await render();
  expect(container.querySelector<HTMLDialogElement>("dialog")?.open).toBe(
    false,
  );
  expect(container.querySelector(".execution-label")?.textContent).toBe(
    "permissionWorkspace",
  );
  expect(ensureThread).not.toHaveBeenCalled();
});
