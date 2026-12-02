import { defineConfig } from "tsup";
import { cpSync } from "node:fs";

export default defineConfig({
  entry: ["src/index.ts", "src/desktop.ts"],
  format: ["esm"],
  outDir: "dist",
  splitting: false,
  clean: true,
  noExternal: ["@grimoire/core"],
  onSuccess: async () => {
    cpSync("src/skills", "dist/skills", { recursive: true });
  },
});
