import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Data comes from public/data/repos.json, written by `npm run data` from ../results.
export default defineConfig({
  devtools: false,
  plugins: [react()],
  server: { port: 5174 },
});
