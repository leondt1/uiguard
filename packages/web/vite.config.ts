import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === "singlefile";
  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(isSingleFile ? [viteSingleFile()] : []),
    ],
    build: {
      outDir: isSingleFile ? "dist-singlefile" : "dist",
      emptyOutDir: true,
    },
    server: {
      port: 4173,
      proxy: {
        "/api": "http://127.0.0.1:4173",
      },
    },
  };
});
