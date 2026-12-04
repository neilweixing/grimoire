// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceGitBranch } from "./git-branch";

const fixture = vi.hoisted(() => ({ api: vi.fn(), id: "one" }));
vi.mock("../shared/api/api", () => ({ api: fixture.api }));
vi.mock("./context", () => ({ useWorkspace: () => ({ id: fixture.id }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let branch: string | null;
function Fixture() {
  branch = useWorkspaceGitBranch();
  return null;
}
async function render() {
  root ??= createRoot(document.createElement("div"));
  await act(async () => root!.render(<Fixture />));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  fixture.id = "one";
  fixture.api.mockReset();
  vi.useRealTimers();
});

it("refreshes changed branches and clears missing, failed and invalid results", async () => {
  vi.useFakeTimers();
  fixture.api
    .mockResolvedValueOnce({ branch: "main" })
    .mockResolvedValueOnce({ branch: "feature/new" })
    .mockResolvedValueOnce({ branch: null })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ branch: 42 });
  await render();
  expect(branch).toBe("main");
  expect(fixture.api).toHaveBeenCalledWith(
    "/pi/workspaces/one/git",
    expect.any(Object),
  );
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(branch).toBe("feature/new");
  for (let index = 0; index < 3; index++) {
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(branch).toBeNull();
  }
});

it("discards old workspace responses and clears the branch immediately on switching", async () => {
  const pending: Array<(result: unknown) => void> = [];
  fixture.api.mockImplementation(
    () => new Promise((resolve) => pending.push(resolve)),
  );
  await render();
  fixture.id = "two";
  await render();
  expect(branch).toBeNull();
  await act(async () => pending[1]!({ branch: "second-project" }));
  await act(async () => pending[0]!({ branch: "stale-project" }));
  expect(branch).toBe("second-project");
  fixture.id = "three";
  await render();
  expect(branch).toBeNull();
});

it("serializes polling and window-focus refreshes and stops on unmount", async () => {
  vi.useFakeTimers();
  const pending: Array<(result: unknown) => void> = [];
  fixture.api.mockImplementation(
    () => new Promise((resolve) => pending.push(resolve)),
  );
  await render();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
    window.dispatchEvent(new Event("focus"));
  });
  expect(pending).toHaveLength(1);
  await act(async () => pending[0]!({ branch: "main" }));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(pending).toHaveLength(2);
  const signal = fixture.api.mock.calls[1]![1].signal as AbortSignal;
  await act(async () => root!.unmount());
  root = undefined;
  expect(signal.aborted).toBe(true);
  await act(async () => {
    pending[1]!({ branch: "late" });
    await vi.advanceTimersByTimeAsync(10000);
    window.dispatchEvent(new Event("focus"));
  });
  expect(pending).toHaveLength(2);
});
