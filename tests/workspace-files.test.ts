import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  workspaceFileContentSchema,
  workspaceFileSearchSchema,
  workspaceFileTreeSchema,
} from "../packages/grimoire-core/src/index";
import { createApp } from "../apps/grimoire-agent/src/app";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";

let directory: string;
let projectDir: string;
let extraDir: string;
let outsideDir: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-workspace-files-"));
  projectDir = join(directory, "project");
  extraDir = join(directory, "extra");
  outsideDir = join(directory, "outside");
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(extraDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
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

describe("workspace files APIs", () => {
  it("lists root and nested directories sorted directories-first, skipping .git and escaping symlinks", async () => {
    mkdirSync(join(projectDir, ".git"), { recursive: true });
    writeFileSync(join(projectDir, ".git", "HEAD"), "ref: refs/heads/main\n");
    mkdirSync(join(projectDir, "src"), { recursive: true });
    writeFileSync(join(projectDir, "src", "index.ts"), "export const x = 1;\n");
    writeFileSync(join(projectDir, "README.md"), "# Hello\n");
    writeFileSync(join(projectDir, "alpha.txt"), "abc\n");
    writeFileSync(join(outsideDir, "secret.txt"), "secret\n");
    symlinkSync(
      join(outsideDir, "secret.txt"),
      join(projectDir, "escape-link.txt"),
    );

    const app = createTestApp();
    try {
      const rootRes = await app.request(
        "/api/pi/workspaces/default/files/tree",
      );
      expect(rootRes.status).toBe(200);
      const rootTree = workspaceFileTreeSchema.parse(await rootRes.json());
      expect(rootTree.path).toBe("");
      expect(rootTree.entries.map((entry) => entry.name)).toEqual([
        "src",
        "alpha.txt",
        "README.md",
      ]);
      expect(rootTree.entries[0]?.type).toBe("directory");
      expect(rootTree.entries[0]?.size).toBeNull();
      expect(rootTree.entries[1]?.type).toBe("file");
      expect(rootTree.entries[1]?.size).toBe(4);

      const nestedRes = await app.request(
        "/api/pi/workspaces/default/files/tree?path=src",
      );
      expect(nestedRes.status).toBe(200);
      const nestedTree = workspaceFileTreeSchema.parse(await nestedRes.json());
      expect(nestedTree.path).toBe("src");
      expect(nestedTree.entries.map((entry) => entry.path)).toEqual([
        "src/index.ts",
      ]);
    } finally {
      await app.dispose();
    }
  });

  it("searches files case-insensitively and skips node_modules and .git", async () => {
    mkdirSync(join(projectDir, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(projectDir, "node_modules", "pkg", "needle.ts"), "x");
    mkdirSync(join(projectDir, ".git"), { recursive: true });
    writeFileSync(join(projectDir, ".git", "needle"), "x");
    mkdirSync(join(projectDir, "src", "components"), { recursive: true });
    writeFileSync(join(projectDir, "src", "components", "NeedleCard.tsx"), "x");
    writeFileSync(join(projectDir, "src", "my-needle.ts"), "x");

    const app = createTestApp();
    try {
      const res = await app.request(
        "/api/pi/workspaces/default/files/search?q=needle",
      );
      expect(res.status).toBe(200);
      const result = workspaceFileSearchSchema.parse(await res.json());
      expect(result.entries.map((entry) => entry.path)).toEqual([
        "src/components/NeedleCard.tsx",
        "src/my-needle.ts",
      ]);
    } finally {
      await app.dispose();
    }
  });

  it("reads code, markdown, image, pdf, binary, and oversized text files", async () => {
    writeFileSync(join(projectDir, "app.ts"), "export const ok = true;\n");
    writeFileSync(join(projectDir, "notes.md"), "# Title\n\nBody\n");
    writeFileSync(
      join(projectDir, "icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    writeFileSync(
      join(projectDir, "pixel.png"),
      Buffer.from([137, 80, 78, 71]),
    );
    writeFileSync(join(projectDir, "doc.pdf"), "%PDF-1.4\n");
    writeFileSync(join(projectDir, "data.bin"), Buffer.from([1, 2, 0, 3]));
    writeFileSync(join(projectDir, "huge.txt"), "a".repeat(1024 * 1024 + 32));

    const app = createTestApp();
    try {
      const code = workspaceFileContentSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=app.ts",
          )
        ).json(),
      );
      expect(code).toMatchObject({
        kind: "text",
        language: "typescript",
        content: "export const ok = true;\n",
        tooLarge: false,
      });

      const md = workspaceFileContentSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=notes.md",
          )
        ).json(),
      );
      expect(md).toMatchObject({
        kind: "markdown",
        language: "markdown",
        content: "# Title\n\nBody\n",
      });

      const svg = workspaceFileContentSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=icon.svg",
          )
        ).json(),
      );
      expect(svg).toMatchObject({
        kind: "image",
        mimeType: "image/svg+xml",
        content: null,
      });

      const pdf = workspaceFileContentSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=doc.pdf",
          )
        ).json(),
      );
      expect(pdf).toMatchObject({
        kind: "pdf",
        mimeType: "application/pdf",
        content: null,
      });

      const bin = workspaceFileContentSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=data.bin",
          )
        ).json(),
      );
      expect(bin).toMatchObject({
        kind: "binary",
        content: null,
      });

      const huge = workspaceFileContentSchema.parse(
        await (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=huge.txt",
          )
        ).json(),
      );
      expect(huge).toMatchObject({
        kind: "text",
        tooLarge: true,
        content: null,
      });
    } finally {
      await app.dispose();
    }
  });

  it("serves raw preview files with hardened headers and rejects unsupported or missing files", async () => {
    writeFileSync(
      join(projectDir, "diagram.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    writeFileSync(join(projectDir, "report.pdf"), "%PDF-1.7\n");
    writeFileSync(join(projectDir, "script.ts"), "console.log(1);\n");
    writeFileSync(
      join(projectDir, "big.png"),
      Buffer.alloc(20 * 1024 * 1024 + 1),
    );

    const app = createTestApp();
    try {
      const svgRes = await app.request(
        "/api/pi/workspaces/default/files/raw?path=diagram.svg",
      );
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");
      expect(svgRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(svgRes.headers.get("content-security-policy")).toBe("sandbox");
      expect(svgRes.headers.get("cache-control")).toBe("no-store");

      const pdfRes = await app.request(
        "/api/pi/workspaces/default/files/raw?path=report.pdf",
      );
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");

      const unsupportedRes = await app.request(
        "/api/pi/workspaces/default/files/raw?path=script.ts",
      );
      expect(unsupportedRes.status).toBe(415);

      const bigRes = await app.request(
        "/api/pi/workspaces/default/files/raw?path=big.png",
      );
      expect(bigRes.status).toBe(413);

      const missingRes = await app.request(
        "/api/pi/workspaces/default/files/raw?path=missing.png",
      );
      expect(missingRes.status).toBe(404);
    } finally {
      await app.dispose();
    }
  });

  it("blocks path traversal, escaping symlinks, and unregistered folders", async () => {
    writeFileSync(join(outsideDir, "secret.txt"), "top-secret");
    symlinkSync(join(outsideDir, "secret.txt"), join(projectDir, "escape.txt"));

    const app = createTestApp();
    try {
      expect(
        (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=../outside/secret.txt",
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request(
            `/api/pi/workspaces/default/files/content?path=${encodeURIComponent(join(outsideDir, "secret.txt"))}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=escape.txt",
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request(
            `/api/pi/workspaces/default/files/tree?folder=${encodeURIComponent(outsideDir)}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request(
            "/api/pi/workspaces/default/files/content?path=nonexistent.txt",
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await app.request(
            "/api/pi/workspaces/default/files/tree?path=missing-dir",
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await app.request(
            `/api/pi/workspaces/default/files/tree?path=${encodeURIComponent("\\etc")}`,
          )
        ).status,
      ).toBe(403);
    } finally {
      await app.dispose();
    }
  });

  it("supports additionalPaths registered on the workspace", async () => {
    writeFileSync(join(extraDir, "shared.ts"), "export const shared = 42;\n");

    const app = createTestApp();
    try {
      const updateRes = await app.request("/api/pi/workspaces/default", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ additionalPaths: [extraDir] }),
      });
      expect(updateRes.status).toBe(200);
      const updated = (await updateRes.json()) as {
        additionalPaths: string[];
      };
      const canonicalExtra = updated.additionalPaths[0]!;

      const treeRes = await app.request(
        `/api/pi/workspaces/default/files/tree?folder=${encodeURIComponent(canonicalExtra)}`,
      );
      expect(treeRes.status).toBe(200);
      const tree = workspaceFileTreeSchema.parse(await treeRes.json());
      expect(tree.entries.map((entry) => entry.name)).toEqual(["shared.ts"]);

      const contentRes = await app.request(
        `/api/pi/workspaces/default/files/content?path=shared.ts&folder=${encodeURIComponent(canonicalExtra)}`,
      );
      expect(contentRes.status).toBe(200);
      const content = workspaceFileContentSchema.parse(await contentRes.json());
      expect(content.content).toBe("export const shared = 42;\n");
    } finally {
      await app.dispose();
    }
  });
});
