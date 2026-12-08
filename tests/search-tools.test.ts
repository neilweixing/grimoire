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
import { NativeSandboxExecutor } from "../apps/grimoire-agent/src/execution/sandbox";
import {
  AuditLog,
  PermissionPolicy,
  protectTool,
} from "../apps/grimoire-agent/src/execution/permissions";
import {
  createGuardedFindTool,
  createGuardedGrepTool,
  findFilesInDirectory,
  grepInNode,
} from "../apps/grimoire-agent/src/execution/search-operations";
import { createHostedTools } from "../apps/grimoire-agent/src/execution/hosted-tools";
import { IntegrationStore } from "../apps/grimoire-agent/src/integrations/integrations";
import { SkillCatalog } from "../apps/grimoire-agent/src/integrations/skill-catalog";

let root: string;
let workspace: string;
let dataDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "grimoire-search-"));
  workspace = join(root, "workspace");
  dataDir = join(root, "data");
  mkdirSync(join(workspace, "src", "nested"), { recursive: true });
  mkdirSync(join(workspace, "node_modules", "pkg"), { recursive: true });
  mkdirSync(join(workspace, ".git"), { recursive: true });
  mkdirSync(join(workspace, "ignored-dir"), { recursive: true });
  writeFileSync(
    join(workspace, ".gitignore"),
    "ignored-dir/\n*.log\n!keep.log\n",
  );
  writeFileSync(
    join(workspace, "src", "app.ts"),
    [
      "export const greeting = 'Hello Grimoire';",
      "export function searchTarget(x: number) {",
      "  return x + 1;",
      "}",
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(workspace, "src", "nested", "helper.ts"),
    "export const SEARCHTARGET = 'case-check';\n",
  );
  writeFileSync(
    join(workspace, "src", "notes.md"),
    "Documentation for searchTarget.\n",
  );
  writeFileSync(
    join(workspace, "node_modules", "pkg", "index.ts"),
    "export const searchTarget = 'dep';\n",
  );
  writeFileSync(
    join(workspace, ".git", "HEAD"),
    "ref: refs/heads/searchTarget\n",
  );
  writeFileSync(
    join(workspace, "ignored-dir", "secret.ts"),
    "export const searchTarget = 'ignored';\n",
  );
  writeFileSync(join(workspace, "debug.log"), "searchTarget in log\n");
  writeFileSync(join(workspace, "keep.log"), "searchTarget in keep\n");
  writeFileSync(
    join(workspace, "src", "binary.bin"),
    Buffer.from([0x61, 0x00, 0x73, 0x65, 0x61, 0x72, 0x63, 0x68]),
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function createContext() {
  return {
    cwd: workspace,
    hasUI: false,
    sessionManager: { getSessionId: () => "thread-1" },
    ui: { confirm: async () => false },
  } as never;
}

describe("native find and grep tools", () => {
  it("finds files by glob while respecting .gitignore and skipping .git and node_modules", async () => {
    const matches = await findFilesInDirectory(workspace, "*.ts", {
      limit: 100,
    });
    expect(matches).toEqual(["src/app.ts", "src/nested/helper.ts"]);

    const nested = await findFilesInDirectory(workspace, "src/**/*.ts", {
      limit: 100,
    });
    expect(nested).toEqual(["src/app.ts", "src/nested/helper.ts"]);

    const logs = await findFilesInDirectory(workspace, "*.log", { limit: 100 });
    expect(logs).toEqual(["keep.log"]);
  });

  it("skips symlinked directories to prevent traversal loops", async () => {
    symlinkSync(workspace, join(workspace, "src", "loop"));
    const matches = await findFilesInDirectory(workspace, "*.ts", {
      limit: 100,
    });
    expect(matches).toEqual(["src/app.ts", "src/nested/helper.ts"]);
  });

  it("ignores malformed .gitignore patterns while keeping valid ignore rules active", async () => {
    writeFileSync(
      join(workspace, ".gitignore"),
      "[unclosed\nignored-dir/\n*.log\n!keep.log\n",
    );
    const matches = await findFilesInDirectory(workspace, "*.ts", {
      limit: 100,
    });
    expect(matches).toEqual(["src/app.ts", "src/nested/helper.ts"]);
  });

  it("searches contents in pure Node mode with glob, ignoreCase, literal, context, and limits", async () => {
    const basic = await grepInNode(workspace, true, {
      pattern: "searchTarget",
      glob: "*.ts",
    });
    expect(basic.content[0].text).toBe(
      "src/app.ts:2: export function searchTarget(x: number) {",
    );
    expect(basic.details).toBeUndefined();

    const insensitive = await grepInNode(workspace, true, {
      pattern: "searchtarget",
      ignoreCase: true,
      glob: "src/**/*.ts",
    });
    expect(insensitive.content[0].text).toContain("src/app.ts:2:");
    expect(insensitive.content[0].text).toContain("src/nested/helper.ts:1:");

    const withContext = await grepInNode(workspace, true, {
      pattern: "searchTarget(x: number)",
      literal: true,
      context: 1,
      path: "src/app.ts",
    });
    expect(withContext.content[0].text).toContain(
      "src/app.ts-1- export const greeting = 'Hello Grimoire';",
    );
    expect(withContext.content[0].text).toContain(
      "src/app.ts:2: export function searchTarget(x: number) {",
    );
    expect(withContext.content[0].text).toContain(
      "src/app.ts-3-   return x + 1;",
    );

    const limited = await grepInNode(workspace, true, {
      pattern: "searchTarget",
      ignoreCase: true,
      limit: 1,
    });
    expect(limited.details?.matchLimitReached).toBe(1);
    expect(limited.content[0].text).toContain("1 matches limit reached");
  });

  it("returns non-error empty results when searches have no matches", async () => {
    const noGrep = await grepInNode(workspace, true, {
      pattern: "nonexistent_token_xyz",
    });
    expect(noGrep.content[0].text).toBe("No matches found");
    expect(noGrep.details).toBeUndefined();

    const policy = new PermissionPolicy();
    const executor = new NativeSandboxExecutor(workspace);
    const full = new NativeSandboxExecutor(workspace, true);
    const audit = new AuditLog(join(dataDir, "audit.jsonl"));
    const findTool = protectTool(
      createGuardedFindTool(
        workspace,
        (path) => executor.checkPath(path),
        async () => true,
      ),
      policy,
      (mode) => (mode === "full" ? full : executor),
      audit,
    );
    const noFind = await findTool.execute(
      "call-find-empty",
      { pattern: "*.rs" },
      new AbortController().signal,
      undefined,
      createContext(),
    );
    expect(noFind.content[0]).toEqual({
      type: "text",
      text: "No files found matching pattern",
    });
  });

  it("runs find and grep without approval in read-only and workspace modes even when shell is unavailable", async () => {
    const policy = new PermissionPolicy();
    policy.setMode("thread-1", "read-only");
    const executor = new NativeSandboxExecutor(workspace);
    const full = new NativeSandboxExecutor(workspace, true);
    const audit = new AuditLog(join(dataDir, "audit.jsonl"));
    const integrations = new IntegrationStore(
      join(dataDir, "integrations"),
      join(dataDir, "integrations"),
      join(dataDir, "global-skills"),
      join(dataDir, "system-skills"),
    );
    const skills = new SkillCatalog(integrations, workspace);
    const tools = createHostedTools({
      workspace,
      skills,
      policy,
      executorFor: (mode) => (mode === "full" ? full : executor),
      audit,
    });
    const findTool = tools.find((tool) => tool.name === "find")!;
    const grepTool = tools.find((tool) => tool.name === "grep")!;
    expect(findTool).toBeDefined();
    expect(grepTool).toBeDefined();

    const found = await findTool.execute(
      "call-find",
      { pattern: "*.ts" },
      new AbortController().signal,
      undefined,
      createContext(),
    );
    expect((found.content[0] as { text: string }).text).toBe(
      "src/app.ts\nsrc/nested/helper.ts",
    );

    const grepped = await grepTool.execute(
      "call-grep",
      { pattern: "Hello Grimoire", literal: true },
      new AbortController().signal,
      undefined,
      createContext(),
    );
    expect((grepped.content[0] as { text: string }).text).toBe(
      "src/app.ts:1: export const greeting = 'Hello Grimoire';",
    );
  });

  it("falls back to Node search when ripgrep is absent and aborts on signal", async () => {
    const policy = new PermissionPolicy();
    const executor = new NativeSandboxExecutor(workspace);
    const audit = new AuditLog(join(dataDir, "audit.jsonl"));
    const grepTool = protectTool(
      createGuardedGrepTool(
        workspace,
        (path) => executor.checkPath(path),
        async () => undefined,
      ),
      policy,
      () => executor,
      audit,
    );
    const result = await grepTool.execute(
      "call-grep-fallback",
      { pattern: "searchTarget", path: "src" },
      new AbortController().signal,
      undefined,
      createContext(),
    );
    expect((result.content[0] as { text: string }).text).toContain(
      "app.ts:2: export function searchTarget(x: number) {",
    );

    const controller = new AbortController();
    controller.abort();
    await expect(
      grepTool.execute(
        "call-grep-aborted",
        { pattern: "searchTarget" },
        controller.signal,
        undefined,
        createContext(),
      ),
    ).rejects.toThrow();
  });
});
