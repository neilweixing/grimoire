import { homedir } from "node:os";
import { join, resolve } from "node:path";

// Configure Pi-aware plugins before their modules capture paths at load time.
// Keep explicit user overrides and the real home directory intact.
const dataDir = process.env.GRIMOIRE_DESKTOP_DATA
  ? resolve(process.env.GRIMOIRE_DESKTOP_DATA)
  : join(homedir(), ".grimoire");
process.env.PI_CODING_AGENT_DIR ||= join(dataDir, "agent");
