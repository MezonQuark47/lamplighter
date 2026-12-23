import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  // Relative paths, so the built site works from any folder of any host.
  base: "./",
  define: {
    __NETWORK__: JSON.stringify(process.env.LAMPLIGHTER_NETWORK ?? "nile"),
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});
