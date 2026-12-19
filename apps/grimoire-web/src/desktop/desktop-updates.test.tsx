// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DesktopUpdateCommand, DesktopUpdateState } from "@grimoire/core";
import { DesktopUpdatesProvider, UpdateButton } from "./desktop-updates";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
let check: () => void;
let publish: (state: DesktopUpdateState) => void;
const idle: DesktopUpdateState = {
  currentVersion: "1.0.0",
  availableVersion: null,
  releaseNotes: "",
  phase: "idle",
  percent: 0,
  capability: "automatic",
  error: null,
};
const command = vi.fn(async (_request: DesktopUpdateCommand) => idle);
const dialog = () => container.querySelector("dialog[open]");

beforeEach(async () => {
  command.mockReset();
  Object.assign(window, {
    grimoireDesktop: {
      updates: {
        command,
        onState: (listener: typeof publish) => {
          publish = listener;
          return () => {};
        },
        onCheck: (listener: typeof check) => {
          check = listener;
          return () => {};
        },
      },
    },
  });
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <UpdateButton />
      </DesktopUpdatesProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.grimoireDesktop;
});

it("keeps background checks silent and downloads a menu result only on confirmation", async () => {
  const offer = {
    ...idle,
    phase: "available" as const,
    availableVersion: "1.1.0",
  };
  await act(async () => publish(offer));
  expect(dialog()).toBeNull();
  command.mockResolvedValueOnce({ ...offer, availableVersion: "1.2.0" });
  await act(async () => check());
  expect(command).toHaveBeenLastCalledWith({ action: "check" });
  expect(dialog()?.textContent).toContain("1.2.0");
  await act(async () =>
    dialog()!
      .querySelector<HTMLButtonElement>("footer button:last-child")!
      .click(),
  );
  expect(command).toHaveBeenLastCalledWith({ action: "download" });
});

it("shows a failed check and lets the user retry without an available version", async () => {
  command.mockResolvedValueOnce({ ...idle, phase: "error", error: "failed" });
  await act(async () => check());
  expect(dialog()?.querySelector('[role="alert"]')).toBeTruthy();
  command.mockResolvedValueOnce({ ...idle, phase: "up-to-date" });
  await act(async () =>
    dialog()!
      .querySelector<HTMLButtonElement>("footer button:last-child")!
      .click(),
  );
  expect(command).toHaveBeenLastCalledWith({ action: "check" });
  expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
  expect(dialog()?.textContent).toContain(idle.currentVersion);
});
