import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { resultsPlugin } from "./dev/results-plugin.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const results = fileURLToPath(new URL("../results", import.meta.url));
const proxy = { "/api/explain": "http://127.0.0.1:8765" };

// https://vite.dev/config/
export default defineConfig({
  // Off: Vite DevTools claims ⌘K / Ctrl+K for its own palette, which is DriftGuard's
  // command palette (DESIGN.md §2), and adds a floating button over the app.
  devtools: false,
  plugins: [react(), tailwindcss(), resultsPlugin(results, repoRoot)],
  server: { proxy },
  preview: { proxy },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
