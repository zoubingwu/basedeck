import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  root: "src/mainview",
  plugins: [react(), tailwindcss(), tsconfigPaths()],
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 20000,
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      allow: ["../.."],
    },
  },
});
