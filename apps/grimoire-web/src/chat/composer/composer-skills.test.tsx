// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { workspaceApi } from "../../workspaces/api";
import { ComposerSkillsProvider, useComposerSkills } from "./composer-skills";

const context = vi.hoisted(() => ({ workspaceId: "fixture" }));
vi.mock("../../workspaces/context", () => ({
  useWorkspace: () => ({ id: context.workspaceId }),
}));
vi.mock("../../workspaces/api", () => ({ workspaceApi: vi.fn() }));

it("retains the current Skill catalog while refreshing suggestions", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const initial = [
    {
      name: "1password",
      filePath: "/old/SKILL.md",
      description: "Fixture",
      enabled: true,
    },
  ];
  let release!: (value: typeof initial) => void;
  vi.mocked(workspaceApi)
    .mockResolvedValueOnce(initial)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve as typeof release;
        }),
    );
  let current!: ReturnType<typeof useComposerSkills>;
  function Fixture() {
    current = useComposerSkills();
    return null;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <ComposerSkillsProvider>
          <Fixture />
        </ComposerSkillsProvider>,
      ),
    );
    expect(current.skills).toEqual(initial);
    let refreshing!: Promise<void>;
    await act(async () => {
      refreshing = current.reload();
    });
    expect(current.pending).toBe(true);
    expect(current.skills).toEqual(initial);
    const replacement = [{ ...initial[0]!, filePath: "/new/SKILL.md" }];
    await act(async () => {
      release(replacement);
      await refreshing;
    });
    expect(current.pending).toBe(false);
    expect(current.skills).toEqual(replacement);
  } finally {
    await act(async () => root.unmount());
    vi.resetAllMocks();
  }
});

it("clears another workspace's catalog and ignores its late response", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let release!: (value: unknown) => void;
  vi.mocked(workspaceApi).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const replacement = [
    {
      name: "analysis",
      filePath: "/second/SKILL.md",
      description: "Second workspace",
      enabled: true,
    },
  ];
  vi.mocked(workspaceApi).mockResolvedValueOnce(replacement);
  let current!: ReturnType<typeof useComposerSkills>;
  function Fixture() {
    current = useComposerSkills();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = () =>
    act(async () =>
      root.render(
        <ComposerSkillsProvider>
          <Fixture />
        </ComposerSkillsProvider>,
      ),
    );
  try {
    await render();
    context.workspaceId = "second";
    await render();
    expect(current.skills).toEqual(replacement);
    await act(async () => {
      release([{ ...replacement[0]!, filePath: "/first/SKILL.md" }]);
    });
    expect(current.skills).toEqual(replacement);
    expect(current.pending).toBe(false);
  } finally {
    await act(async () => root.unmount());
    context.workspaceId = "fixture";
    vi.resetAllMocks();
  }
});
