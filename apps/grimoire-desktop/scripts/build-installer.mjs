import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { installerOptions } from "./installer-config.mjs";

const require = createRequire(import.meta.url);
const options = installerOptions(
  process.argv.slice(2),
  process.env,
  process.platform,
  require("../package.json").build?.mac?.identity,
);
const result = spawnSync(
  process.execPath,
  [require.resolve("electron-builder/cli.js"), ...options.args],
  {
    env: options.env,
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
