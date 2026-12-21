import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  JsonFileStore,
  writeJsonFile,
} from "../apps/grimoire-agent/src/shared/json-file-store";
import { AuditLog } from "../apps/grimoire-agent/src/execution/permissions";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-json-store-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it("serializes concurrent async updates without losing writes", async () => {
  const store = new JsonFileStore<{ count: number }>(
    join(directory, "state.json"),
  );
  store.write({ count: 0 });
  await Promise.all(
    Array.from({ length: 25 }, () =>
      store.update((current) => ({ count: (current?.count ?? 0) + 1 })),
    ),
  );
  expect(store.read()).toEqual({ count: 25 });
  expect(JSON.parse(readFileSync(store.path, "utf8"))).toEqual({ count: 25 });
});

it("writes through a unique temp file and leaves no temp files behind", () => {
  const path = join(directory, "workspaces.json");
  writeJsonFile(path, [{ id: "default" }]);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual([{ id: "default" }]);
  expect(
    readdirSync(directory).filter((name) => name.endsWith(".tmp")),
  ).toEqual([]);
  expect(existsSync(path)).toBe(true);
});

it("keeps the previous file when an atomic write fails", () => {
  const path = join(directory, "state.json");
  writeJsonFile(path, { count: 1 });
  const before = readFileSync(path, "utf8");
  chmodSync(directory, 0o500);
  try {
    expect(() => writeJsonFile(path, { count: 2 })).toThrow();
  } finally {
    chmodSync(directory, 0o700);
  }
  expect(readFileSync(path, "utf8")).toBe(before);
});

it("buffers audit lines and rotates by size", () => {
  const path = join(directory, "audit.jsonl");
  const audit = new AuditLog(path, 120, 2);
  audit.record("thread", "call-1", "read", { path: "a" }, "completed");
  audit.record("thread", "call-2", "read", { path: "b" }, "completed");
  audit.flush();
  expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(2);
  for (let index = 0; index < 5; index++)
    audit.record("thread", `call-${index}`, "read", { path: "x" }, "completed");
  audit.flush();
  expect(existsSync(`${path}.1`)).toBe(true);
  audit.close();
});

it("does not poll for the first message when generating a title", async () => {
  const source = readFileSync(
    new URL(
      "../apps/grimoire-agent/src/sessions/pi-service.ts",
      import.meta.url,
    ),
    "utf8",
  );
  expect(source).not.toContain("attempt < 20");
  expect(source).toContain("rememberFirstInput");
});
