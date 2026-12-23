import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "fs";

const VERSION = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version;

// base relativa: Electron carga dist/index.html con file://
export default defineConfig({
  plugins: [react()],
  base: "./",
  define: { __VERSION_APP__: JSON.stringify(VERSION) },   // «Acerca de»: la de package.json, la misma que publica el instalador
  server: { port: 5173 },
  build: { outDir: "dist", chunkSizeWarningLimit: 2000 },
});
