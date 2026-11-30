import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";

const version = JSON.parse(
  readFileSync(
    new URL("../grimoire-desktop/package.json", import.meta.url),
    "utf8",
  ),
).version;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.GRIMOIRE_AGENT_URL || "http://127.0.0.1:3001",
        // The API compares Origin with the incoming host, including its port.
        changeOrigin: false,
      },
    },
  },
});
