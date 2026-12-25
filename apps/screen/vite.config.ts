import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** `table.html` is dev-only: never add it to `rollupOptions.input`. */
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL("./index.html", import.meta.url)) },
  },
});
