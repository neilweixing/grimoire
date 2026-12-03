import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it.skipIf(process.platform === "win32")(
  "preserves and prints the desktop log when the packaged app exits unsuccessfully",
  () => {
    const root = mkdtempSync(join(tmpdir(), "grimoire-smoke-diagnostics-"));
    try {
      const scripts = join(root, "apps", "grimoire-desktop", "scripts");
      mkdirSync(scripts, { recursive: true });
      copyFileSync(
        new URL("../apps/grimoire-desktop/scripts/smoke.mjs", import.meta.url),
        join(scripts, "smoke.mjs"),
      );
      const executable = join(root, "fixture-app");
      const log = "Agent fixture startup failed with a concrete error\n";
      writeFileSync(
        executable,
        `#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const logs = join(process.env.GRIMOIRE_DESKTOP_USER_DATA, "logs");
mkdirSync(logs, { recursive: true });
writeFileSync(join(logs, "desktop.log"), ${JSON.stringify(log)});
writeFileSync(process.env.GRIMOIRE_DESKTOP_SMOKE_REPORT, JSON.stringify({ error: "Agent stopped" }));
process.exit(1);
`,
      );
      chmodSync(executable, 0o755);
      const result = spawnSync(process.execPath, [join(scripts, "smoke.mjs")], {
        cwd: root,
        env: {
          ...process.env,
          GRIMOIRE_SMOKE_APP_PATH: executable,
          GRIMOIRE_SMOKE_VARIANT: "",
          TMPDIR: root,
          TEMP: root,
          TMP: root,
        },
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(log);
      expect(
        readFileSync(
          join(
            root,
            "release",
            `smoke-${process.platform}-${process.arch}.json.log`,
          ),
          "utf8",
        ),
      ).toBe(log);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
