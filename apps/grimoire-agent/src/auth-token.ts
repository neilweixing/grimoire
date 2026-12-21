/** Read the per-launch desktop token and remove it before child processes inherit the environment. */
export function takeAgentToken(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const token = env.GRIMOIRE_AGENT_TOKEN || undefined;
  delete env.GRIMOIRE_AGENT_TOKEN;
  return token;
}
