import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Use the core sources directly, so changes to the core show up without a rebuild.
    alias: [{ find: /^@prompti\/core$/, replacement: fileURLToPath(new URL("../packages/core/src/index.ts", import.meta.url)) }],
  },
  // Tauri expects a fixed port and must see its own errors.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // The app saves the spec on every change. If that file is part of the module graph (the
    // browser demo bundles fixtures/examples/shop.plang), the dev server would reload the page
    // after each save and the open project would be gone.
    watch: { ignored: ["**/src-tauri/**", "**/fixtures/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
