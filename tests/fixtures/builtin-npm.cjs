const { mkdirSync, writeFileSync, appendFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
if (process.env.GRIMOIRE_PLUGIN_INSTALL_LOG)
  appendFileSync(
    process.env.GRIMOIRE_PLUGIN_INSTALL_LOG,
    JSON.stringify(args) + "\n",
  );
const prefix = args[args.indexOf("--prefix") + 1];
const spec = args.find((arg) => /^(pi-memory|pi-web-access)@\d/.test(arg));
if (args[0] !== "install" || !prefix || !spec) process.exit(2);
const at = spec.lastIndexOf("@");
const name = spec.slice(0, at);
const version =
  process.env.GRIMOIRE_PLUGIN_WRONG_VERSION === "1"
    ? "0.0.1"
    : spec.slice(at + 1);
const target = join(prefix, "node_modules", name);
mkdirSync(target, { recursive: true });
writeFileSync(
  join(target, "package.json"),
  JSON.stringify({
    name,
    version,
    type: "module",
    pi: { extensions: ["extension.js"] },
  }),
);
writeFileSync(join(target, "extension.js"), "export default () => {};\n");
if (process.env.GRIMOIRE_PLUGIN_INSTALL_FAILURE === "1") process.exit(1);
