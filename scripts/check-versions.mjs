// Verify the root package and all workspace packages share one version.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) =>
  JSON.parse(readFileSync(join(root, path), "utf8")).version;
const rootVersion = read("package.json");
const packages = [
  "apps/grimoire-agent",
  "apps/grimoire-web",
  "apps/grimoire-desktop",
  "packages/grimoire-core",
];
const mismatches = packages
  .map((path) => ({ path, version: read(join(path, "package.json")) }))
  .filter((entry) => entry.version !== rootVersion);
if (mismatches.length) {
  console.error(
    `Version mismatch: root ${rootVersion}, ${mismatches.map((entry) => `${entry.path} ${entry.version}`).join(", ")}`,
  );
  process.exit(1);
}
console.log(`All packages match version ${rootVersion}.`);
