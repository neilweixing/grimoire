import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  workspaceGitDiffSchema,
  workspaceGitStatusSchema,
} from "../packages/grimoire-core/src/index";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let projectDir: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

const commitAll = (cwd: string, message: string) => {
  git(cwd, "add", "-A");
  git(
    cwd,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    message,
  );
};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-git-changes-"));
  projectDir = join(directory, "project");
  mkdirSync(projectDir, { recursive: true });
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

function createTestApp(workspace = projectDir) {
  return createApp(new SettingsStore(join(directory, "providers.json")), {
    dataDir: join(directory, "data"),
    workspace,
    globalSkillRoot: join(directory, "home-agents"),
    systemSkillRoot: join(directory, "system-skills"),
  });
}

describe("workspace Git status and diff APIs", () => {
  it("reports non-Git folders cleanly without errors", async () => {
    const app = createTestApp();
    try {
      const res = await app.request("/api/pi/workspaces/default/git/status");
      expect(res.status).toBe(200);
      const data = workspaceGitStatusSchema.parse(await res.json());
      expect(data).toEqual({
        isRepo: false,
        branch: null,
        truncated: false,
        summary: { files: 0, additions: 0, deletions: 0 },
        files: [],
        folders: [
          expect.objectContaining({
            name: "project",
            isRepo: false,
            branch: null,
            summary: { files: 0, additions: 0, deletions: 0 },
            files: [],
          }),
        ],
      });
    } finally {
      await app.dispose();
    }
  });

  it("handles unborn branches with staged and untracked files", async () => {
    git(projectDir, "init", "-q", "-b", "main");
    writeFileSync(join(projectDir, "staged.ts"), "export const a = 1;\n");
    git(projectDir, "add", "staged.ts");
    writeFileSync(join(projectDir, "draft.txt"), "hello\nworld\n");

    const app = createTestApp();
    try {
      const statusRes = await app.request(
        "/api/pi/workspaces/default/git/status",
      );
      expect(statusRes.status).toBe(200);
      const status = workspaceGitStatusSchema.parse(await statusRes.json());
      expect(status.isRepo).toBe(true);
      expect(status.branch).toBe("main");
      expect(status.files).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: "staged.ts",
            status: "added",
            staged: true,
            additions: 1,
            deletions: 0,
          }),
          expect.objectContaining({
            path: "draft.txt",
            status: "untracked",
            unstaged: true,
            additions: 2,
            deletions: 0,
          }),
        ]),
      );

      const stagedDiffRes = await app.request(
        "/api/pi/workspaces/default/git/diff?path=staged.ts",
      );
      expect(stagedDiffRes.status).toBe(200);
      const stagedDiff = workspaceGitDiffSchema.parse(
        await stagedDiffRes.json(),
      );
      expect(stagedDiff.patch).toContain("+export const a = 1;");
    } finally {
      await app.dispose();
    }
  });

  it("returns modified, added, deleted, renamed, untracked, binary, and scoped diffs", async () => {
    git(projectDir, "init", "-q", "-b", "main");
    mkdirSync(join(projectDir, "src"), { recursive: true });
    writeFileSync(
      join(projectDir, "src", "app.ts"),
      "const a = 1;\nconst b = 2;\n",
    );
    writeFileSync(
      join(projectDir, "src", "old.ts"),
      "export const old = true;\n",
    );
    writeFileSync(join(projectDir, "src", "remove.ts"), "bye\n");
    commitAll(projectDir, "Initial");

    // Modified (both staged and unstaged changes)
    writeFileSync(
      join(projectDir, "src", "app.ts"),
      "const a = 10;\nconst b = 2;\n",
    );
    git(projectDir, "add", "src/app.ts");
    writeFileSync(
      join(projectDir, "src", "app.ts"),
      "const a = 10;\nconst b = 20;\nconst c = 30;\n",
    );
    // Staged rename
    git(projectDir, "mv", "src/old.ts", "src/renamed.ts");
    // Deleted
    rmSync(join(projectDir, "src", "remove.ts"));
    // Untracked text & binary
    writeFileSync(join(projectDir, "notes.md"), "line 1\nline 2\n");
    writeFileSync(
      join(projectDir, "icon.bin"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
    );

    const app = createTestApp();
    try {
      const statusRes = await app.request(
        "/api/pi/workspaces/default/git/status",
      );
      expect(statusRes.status).toBe(200);
      const status = workspaceGitStatusSchema.parse(await statusRes.json());
      expect(status.isRepo).toBe(true);
      expect(status.branch).toBe("main");
      expect(status.summary.files).toBe(5);
      expect(status.files.find((f) => f.path === "src/app.ts")).toMatchObject({
        status: "modified",
        staged: true,
        unstaged: true,
        additions: 3,
        deletions: 2,
      });
      expect(
        status.files.find((f) => f.path === "src/renamed.ts"),
      ).toMatchObject({
        status: "renamed",
        oldPath: "src/old.ts",
        staged: true,
      });
      expect(
        status.files.find((f) => f.path === "src/remove.ts"),
      ).toMatchObject({
        status: "deleted",
        deletions: 1,
      });
      expect(status.files.find((f) => f.path === "notes.md")).toMatchObject({
        status: "untracked",
        additions: 2,
        deletions: 0,
        binary: false,
      });
      expect(status.files.find((f) => f.path === "icon.bin")).toMatchObject({
        status: "untracked",
        binary: true,
      });

      const stagedOnly = workspaceGitDiffSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/git/diff?path=src/app.ts&scope=staged",
          )
        ).json(),
      );
      expect(stagedOnly.patch).toContain("+const a = 10;");
      expect(stagedOnly.patch).not.toContain("+const c = 30;");

      const unstagedOnly = workspaceGitDiffSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/git/diff?path=src/app.ts&scope=unstaged",
          )
        ).json(),
      );
      expect(unstagedOnly.patch).toContain("+const c = 30;");

      const untrackedDiff = workspaceGitDiffSchema.parse(
        await (
          await app.request("/api/pi/workspaces/default/git/diff?path=notes.md")
        ).json(),
      );
      expect(untrackedDiff.patch).toContain("--- /dev/null");
      expect(untrackedDiff.patch).toContain("+++ b/notes.md");
      expect(untrackedDiff.patch).toContain("+line 1");

      const binaryDiff = workspaceGitDiffSchema.parse(
        await (
          await app.request("/api/pi/workspaces/default/git/diff?path=icon.bin")
        ).json(),
      );
      expect(binaryDiff.binary).toBe(true);
      expect(binaryDiff.patch).toBe("");
    } finally {
      await app.dispose();
    }
  });

  it("scopes status and diffs to a nested subfolder workspace and rejects path traversal", async () => {
    git(projectDir, "init", "-q", "-b", "main");
    const subDir = join(projectDir, "packages", "sub");
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(projectDir, "root.txt"), "root\n");
    writeFileSync(join(subDir, "inside.txt"), "one\n");
    commitAll(projectDir, "Initial");

    writeFileSync(join(projectDir, "root.txt"), "root changed\n");
    writeFileSync(join(subDir, "inside.txt"), "two\n");

    const app = createTestApp(subDir);
    try {
      const status = workspaceGitStatusSchema.parse(
        await (
          await app.request("/api/pi/workspaces/default/git/status")
        ).json(),
      );
      expect(status.files.map((f) => f.path)).toEqual(["inside.txt"]);

      const insideDiff = workspaceGitDiffSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/git/diff?path=inside.txt",
          )
        ).json(),
      );
      expect(insideDiff.patch).toContain("+two");

      const traversal = await app.request(
        "/api/pi/workspaces/default/git/diff?path=../../root.txt",
      );
      expect(traversal.status).toBe(403);

      const abs = await app.request(
        `/api/pi/workspaces/default/git/diff?path=${encodeURIComponent(join(projectDir, "root.txt"))}`,
      );
      expect(abs.status).toBe(403);

      const unknownWs = await app.request(
        "/api/pi/workspaces/unknown/git/status",
      );
      expect(unknownWs.status).toBe(403);
    } finally {
      await app.dispose();
    }
  });

  it("aggregates git status and routes diffs per folder for multi-folder projects", async () => {
    const webDir = join(directory, "web-repo");
    const apiDir = join(directory, "api-repo");
    const notesDir = join(directory, "notes-dir");
    mkdirSync(webDir, { recursive: true });
    mkdirSync(apiDir, { recursive: true });
    mkdirSync(notesDir, { recursive: true });

    git(webDir, "init", "-q", "-b", "main");
    writeFileSync(join(webDir, "index.ts"), "export const v = 1;\n");
    commitAll(webDir, "init web");
    writeFileSync(join(webDir, "index.ts"), "export const v = 2;\n");

    git(apiDir, "init", "-q", "-b", "feat/multi");
    writeFileSync(join(apiDir, "server.ts"), "export const port = 3000;\n");
    commitAll(apiDir, "init api");
    writeFileSync(
      join(apiDir, "server.ts"),
      "export const port = 4000;\nexport const host = 'localhost';\n",
    );

    const app = createTestApp();
    try {
      const createRes = await app.request("/api/pi/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "bundle",
          path: webDir,
          additionalPaths: [apiDir, notesDir],
        }),
      });
      expect(createRes.status).toBe(201);
      const workspace = (await createRes.json()) as {
        id: string;
        path: string;
        additionalPaths: string[];
      };

      const statusRes = await app.request(
        `/api/pi/workspaces/${workspace.id}/git/status`,
      );
      expect(statusRes.status).toBe(200);
      const status = workspaceGitStatusSchema.parse(await statusRes.json());
      expect(status.isRepo).toBe(true);
      expect(status.summary).toEqual({
        files: 2,
        additions: 3,
        deletions: 2,
      });
      expect(status.folders).toHaveLength(3);
      expect(status.folders[0]).toMatchObject({
        name: "web-repo",
        isRepo: true,
        branch: "main",
        summary: { files: 1, additions: 1, deletions: 1 },
      });
      expect(status.folders[1]).toMatchObject({
        name: "api-repo",
        isRepo: true,
        branch: "feat/multi",
        summary: { files: 1, additions: 2, deletions: 1 },
      });
      expect(status.folders[2]).toMatchObject({
        name: "notes-dir",
        isRepo: false,
        branch: null,
        summary: { files: 0, additions: 0, deletions: 0 },
      });

      const apiDiffRes = await app.request(
        `/api/pi/workspaces/${workspace.id}/git/diff?path=server.ts&folder=${encodeURIComponent(workspace.additionalPaths[0]!)}`,
      );
      expect(apiDiffRes.status).toBe(200);
      const apiDiff = workspaceGitDiffSchema.parse(await apiDiffRes.json());
      expect(apiDiff.patch).toContain("+export const port = 4000;");

      const outsideRes = await app.request(
        `/api/pi/workspaces/${workspace.id}/git/diff?path=server.ts&folder=${encodeURIComponent(directory)}`,
      );
      expect(outsideRes.status).toBe(403);

      // Multi-level parent disambiguation when basename and parent match
      const deepA = join(directory, "alpha", "src", "app");
      const deepB = join(directory, "beta", "src", "app");
      mkdirSync(deepA, { recursive: true });
      mkdirSync(deepB, { recursive: true });
      const deepCreate = await app.request("/api/pi/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "deep-bundle",
          path: deepA,
          additionalPaths: [deepB],
        }),
      });
      expect(deepCreate.status).toBe(201);
      const deepWorkspace = (await deepCreate.json()) as { id: string };
      const deepStatus = workspaceGitStatusSchema.parse(
        await (
          await app.request(`/api/pi/workspaces/${deepWorkspace.id}/git/status`)
        ).json(),
      );
      expect(deepStatus.folders.map((entry) => entry.name)).toEqual([
        "alpha/src/app",
        "beta/src/app",
      ]);
    } finally {
      await app.dispose();
    }
  });
});
