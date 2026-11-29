import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base relativa: Electron carga dist/index.html con file://
export default defineConfig({
  plugins: [react()],
  base: "./",
  server: { port: 5173 },
  build: { outDir: "dist", chunkSizeWarningLimit: 2000 },
});
