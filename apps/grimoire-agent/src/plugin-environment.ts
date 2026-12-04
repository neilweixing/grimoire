import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";

// Configure bundled extensions before the SDK or packages capture paths.
// HOME remains the real user home for Skills and external credentials.
const dataDir = process.env.GRIMOIRE_DESKTOP_DATA
  ? resolve(process.env.GRIMOIRE_DESKTOP_DATA)
  : join(homedir(), ".grimoire");
const agentDir = join(dataDir, "agent");
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_MEMORY_DIR = join(agentDir, "memory");
process.env.PI_WEB_ACCESS_CACHE_ROOT = join(agentDir, "pi-web-access", "cache");
// Optional qmd indexing and plugin scratch files also belong to this profile.
process.env.XDG_CACHE_HOME = join(dataDir, "cache");
// Preserve XDG_CONFIG_HOME for MCP servers and credential helpers.
process.env.QMD_CONFIG_DIR = join(dataDir, "config", "qmd");
process.env.INDEX_PATH = join(dataDir, "cache", "qmd", "index.sqlite");
mkdirSync(join(dataDir, "cache", "qmd"), { recursive: true, mode: 0o700 });
const tempDir = join(dataDir, "tmp");
mkdirSync(tempDir, { recursive: true, mode: 0o700 });
process.env.TMPDIR = tempDir;
process.env.TMP = tempDir;
process.env.TEMP = tempDir;
