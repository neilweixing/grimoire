import { fileURLToPath } from "node:url";

// Keep defaults relative to the entry directory in both source and bundled builds.
export const defaultPiDataDir = fileURLToPath(
  new URL("../../../.data/pi", import.meta.url),
);
export const defaultSettingsPath = fileURLToPath(
  new URL("../../../.data/providers.json", import.meta.url),
);
