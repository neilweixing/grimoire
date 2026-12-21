import { expect, it } from "vitest";
import { installerOptions } from "../apps/grimoire-desktop/scripts/installer-config.mjs";

it("creates a complete ad-hoc signature for credential-free macOS builds", () => {
  const args = ["--mac", "dmg", "zip", "--arm64", "--publish", "never"];
  const env = { CSC_IDENTITY_AUTO_DISCOVERY: "false", CSC_LINK: "" };
  const options = installerOptions(args, env, "darwin");
  expect(options.args).toEqual([
    ...args,
    "--config.mac.identity=-",
    "--config.mac.hardenedRuntime=false",
  ]);
  expect(options.env).not.toHaveProperty("CSC_LINK");
  expect(args).toHaveLength(6);
  expect(env.CSC_LINK).toBe("");
});

it.each([
  { CSC_LINK: "fixture-certificate.p12", CSC_KEY_PASSWORD: "fixture" },
  { CSC_NAME: "Developer ID Application: Fixture" },
  { CSC_IDENTITY_AUTO_DISCOVERY: "true" },
])("preserves configured certificate signing: %j", (env) => {
  const args = ["--mac", "dmg"];
  expect(installerOptions(args, env, "darwin")).toEqual({ args, env });
});

it.each([
  ["--mac", "--config.mac.identity=Developer ID Application: Fixture"],
  ["--mac", "-c.mac.identity=-"],
  ["--mac", "--config", "custom.yml"],
])("preserves explicit signing or custom config arguments: %j", (...args) => {
  expect(installerOptions(args, {}, "darwin").args).toEqual(args);
});

it("keeps explicit package identity settings and runtime options authoritative", () => {
  const args = ["--mac", "dmg"];
  expect(installerOptions(args, {}, "darwin", null).args).toEqual(args);
  expect(installerOptions(args, {}, "darwin", "Fixture").args).toEqual(args);
  expect(
    installerOptions(
      [...args, "--config.mac.hardenedRuntime=true"],
      {},
      "darwin",
    ).args,
  ).toEqual([
    ...args,
    "--config.mac.hardenedRuntime=true",
    "--config.mac.identity=-",
  ]);
});

it.each(["win32", "linux"])("leaves %s builds unchanged", (platform) => {
  const args = ["--win", "msi", "nsis", "--x64"];
  expect(installerOptions(args, {}, platform).args).toEqual(args);
});

it("does not add macOS settings to a Windows build on macOS", () => {
  const args = ["--win", "nsis"];
  expect(installerOptions(args, {}, "darwin").args).toEqual(args);
});

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = fileURLToPath(
  new URL("../apps/grimoire-desktop/", import.meta.url),
);
const desktopPackage = () =>
  JSON.parse(readFileSync(join(desktopRoot, "package.json"), "utf8"));

it("lists every packaged main-process module in the explicit build whitelist", () => {
  const pkg = desktopPackage();
  const files = new Set(pkg.build.files);
  expect(files.has("src/main.cjs")).toBe(true);
  expect(files.has("src/preload.cjs")).toBe(true);
  for (const module of [
    "src/browser/embedded-browser.cjs",
    "src/browser/browser-tools.cjs",
    "src/browser/key-policy.cjs",
    "src/browser/page-scripts.cjs",
    "src/browser/cdp-actions.cjs",
    "src/profile/rotating-log.cjs",
    "src/profile/smoke-runner.cjs",
  ]) {
    expect(files.has(module), module).toBe(true);
    expect(existsSync(join(desktopRoot, module)), module).toBe(true);
  }
  // Compiled desktop modules are produced by `compile` and must stay listed;
  // the TypeScript source is not packaged because runtime loads the .cjs.
  expect(files.has("dist/profile/agent-auth.cjs")).toBe(true);
  expect(files.has("src/profile/agent-auth.ts")).toBe(false);
  expect(existsSync(join(desktopRoot, "src/profile/agent-auth.ts"))).toBe(true);
  const compileConfig = readFileSync(
    join(desktopRoot, "tsup.config.ts"),
    "utf8",
  );
  expect(compileConfig).toContain("src/profile/agent-auth.ts");
  // Development and test-only files stay out of the installer.
  for (const file of files)
    expect(
      file.startsWith("src/") ||
        file.startsWith("dist/") ||
        file === "package.json",
      `unexpected packaged file: ${file}`,
    ).toBe(true);
});

it("keeps extraResources limited to staged agent and web output", () => {
  const pkg = desktopPackage();
  const sources = pkg.build.extraResources.map((entry) => entry.from);
  expect(sources).toEqual([
    "stage/agent",
    "stage/agent/node_modules",
    "stage/web",
  ]);
});
