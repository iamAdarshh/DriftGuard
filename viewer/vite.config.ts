import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Data comes from public/data/repos.json, written by `npm run data` from ../results.
const proxy = { "/api/onboarding": "http://127.0.0.1:8766" };

export default defineConfig({
  devtools: false,
  plugins: [react()],
  server: { port: 5174, strictPort: true, proxy },
  preview: { port: 4173, strictPort: true, proxy },
});
