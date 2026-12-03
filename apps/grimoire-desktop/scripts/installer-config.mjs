export function installerOptions(args, sourceEnv, platform, macIdentity) {
  const env = { ...sourceEnv };
  // Empty optional CI secrets must not be interpreted as certificate paths.
  for (const name of [
    "CSC_LINK",
    "CSC_KEY_PASSWORD",
    "WIN_CSC_LINK",
    "WIN_CSC_KEY_PASSWORD",
    "APPLE_ID",
    "APPLE_APP_SPECIFIC_PASSWORD",
    "APPLE_TEAM_ID",
  ])
    if (!env[name]) delete env[name];
  const buildArgs = [...args];
  const macTarget = args.some((arg) => /^(--mac|-m)(=|$)/.test(arg));
  const otherTarget = args.some((arg) =>
    /^(--win|--linux|-w|-l)(=|$)/.test(arg),
  );
  const customIdentity =
    macIdentity !== undefined ||
    env.CSC_LINK ||
    env.CSC_NAME ||
    env.CSC_IDENTITY_AUTO_DISCOVERY === "true" ||
    args.some((arg) => /^(--config|-c)(=|$|\.mac\.identity(?:=|$))/.test(arg));
  if (platform === "darwin" && (macTarget || !otherTarget) && !customIdentity) {
    buildArgs.push("--config.mac.identity=-");
    // Ad-hoc builds have no Team ID for hardened-runtime library validation.
    if (
      !args.some((arg) =>
        /^(--config|-c)\.mac\.hardenedRuntime(?:=|$)/.test(arg),
      )
    )
      buildArgs.push("--config.mac.hardenedRuntime=false");
  }
  return { args: buildArgs, env };
}
