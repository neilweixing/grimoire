import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createRotatingLog } =
  require("../apps/grimoire-desktop/src/profile/rotating-log.cjs") as {
    createRotatingLog: (path: string) => {
      write(message: string): void;
      flush(): Promise<void>;
      flushSync(): void;
      close(): void;
    };
  };

let directory: string;
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it("flushes buffered lines synchronously when closed", () => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-rotating-log-"));
  const path = join(directory, "desktop.log");
  const log = createRotatingLog(path);
  log.write("final line\n");
  log.close();
  expect(readFileSync(path, "utf8")).toBe("final line\n");
});

it("does not expose secret encryption IPC to renderers", () => {
  const preload = readFileSync(
    join(process.cwd(), "apps/grimoire-desktop/src/preload.cjs"),
    "utf8",
  );
  expect(preload).not.toContain("grimoire:secrets");
  expect(preload).not.toContain("secrets:");
  const main = readFileSync(
    join(process.cwd(), "apps/grimoire-desktop/src/main.cjs"),
    "utf8",
  );
  expect(main).not.toContain('ipcMain.handle("grimoire:secrets');
});
