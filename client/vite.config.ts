import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  build: {
    // Older phones and TVs: Vite's own list moved on to much newer browsers.
    target: ["es2020", "chrome87", "edge88", "firefox78", "safari14"],
    // Vite's default minifier drops `backdrop-filter` where a -webkit- twin sits
    // beside it, which turns the glass look off in the built app.
    cssMinify: "esbuild",
  },
  server: {
    port: 5173,
    strictPort: true,
    // Localhost only by default. The desktop app sets MYFITNESSPLAN_LAN=1 when
    // the tray's "Share on Local Network" is on, which is the only thing that
    // puts the dev server on the network — a plain `npm run dev` is unchanged.
    host: process.env.MYFITNESSPLAN_LAN === "1" ? true : "localhost",
    proxy: {
      // Forward the server's routes to the backend during `npm run dev`, so the
      // client's relative URLs resolve to the API/asset server on port 3000.
      "/api": { target: "http://127.0.0.1:3000", changeOrigin: true },
      "/thumbnails": { target: "http://127.0.0.1:3000", changeOrigin: true },
      "/videos": { target: "http://127.0.0.1:3000", changeOrigin: true },
      "/plan-backgrounds": { target: "http://127.0.0.1:3000", changeOrigin: true },
    },
  },
});
