import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

assert.equal(
  process.platform,
  "darwin",
  "macOS signature verification requires macOS",
);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const release = resolve(process.argv[2] || join(root, "release"));
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
function verify(app) {
  assert.ok(
    existsSync(join(app, "Contents", "Info.plist")),
    `Missing application: ${app}`,
  );
  const actualVersion = execFileSync(
    "/usr/bin/plutil",
    [
      "-extract",
      "CFBundleShortVersionString",
      "raw",
      "-o",
      "-",
      join(app, "Contents", "Info.plist"),
    ],
    { encoding: "utf8" },
  ).trim();
  assert.equal(
    actualVersion,
    version,
    `Unexpected application version: ${app}`,
  );
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], {
    stdio: "inherit",
  });
  console.log(`Verified bundle signature: ${app}`);
}

verify(join(release, "mac-arm64", "Grimoire.app"));
const temporary = mkdtempSync(join(tmpdir(), "grimoire-signature-check-"));
const mount = join(temporary, "dmg");
let mounted = false;
try {
  mkdirSync(mount);
  execFileSync(
    "/usr/bin/hdiutil",
    [
      "attach",
      join(release, `Grimoire-${version}-arm64.dmg`),
      "-readonly",
      "-nobrowse",
      "-quiet",
      "-mountpoint",
      mount,
    ],
    { stdio: "inherit" },
  );
  mounted = true;
  verify(join(mount, "Grimoire.app"));
  const extracted = join(temporary, "zip");
  execFileSync(
    "/usr/bin/ditto",
    ["-x", "-k", join(release, `Grimoire-${version}-arm64.zip`), extracted],
    { stdio: "inherit" },
  );
  verify(join(extracted, "Grimoire.app"));
} finally {
  if (mounted)
    execFileSync("/usr/bin/hdiutil", ["detach", "-quiet", mount], {
      stdio: "inherit",
    });
  rmSync(temporary, { recursive: true, force: true });
}
