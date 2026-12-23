import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", fs: { strict: true } },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "jsdom" }
});
