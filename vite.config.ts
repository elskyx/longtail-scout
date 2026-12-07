import { defineConfig } from "vite";

// Static export for GitHub Pages. Set VITE_BASE to the repo path
// (e.g. "/longtail-scout/") when deploying under a project page.
export default defineConfig({
  base: process.env.VITE_BASE || "./",
  build: {
    outDir: "dist",
    assetsInlineLimit: 4096,
  },
});
