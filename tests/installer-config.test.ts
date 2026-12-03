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
