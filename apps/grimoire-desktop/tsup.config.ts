import { defineConfig } from "tsup";

export default defineConfig({
  entry: { "profile/agent-auth": "src/profile/agent-auth.ts" },
  format: ["cjs"],
  outDir: "dist",
  outExtension: () => ({ js: ".cjs" }),
  clean: true,
  splitting: false,
  sourcemap: false,
  target: "node22",
});
