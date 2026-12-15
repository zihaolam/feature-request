/**
 * The dashboard. `vite build` writes it to `dist/client`, which the Worker serves
 * as static assets. `vite dev` forwards `/api` and `/auth` to `wrangler dev`.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  resolve: {
    // shadcn/ui's import path: `@/components/ui/button`, `@/lib/utils`.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 3300,
    proxy: {
      "/api": "http://localhost:8787",
      "/auth": "http://localhost:8787",
      "/assets": "http://localhost:8787",
      "/widget.js": "http://localhost:8787",
    },
  },
  build: {
    outDir: fileURLToPath(new URL("../../dist/client", import.meta.url)),
    emptyOutDir: true,
    // The Worker serves screenshots at /assets.
    assetsDir: "static",
  },
});
