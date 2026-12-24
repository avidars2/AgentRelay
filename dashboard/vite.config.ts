import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", fs: { strict: true } },
  // The longest tests type whole forms and take most of the usual 5 seconds on a busy
  // machine. One that runs out of time goes on in the page of the next test. What a test
  // waits for has its own, shorter limit.
  test: { testTimeout: 20_000, include: ["src/**/*.test.{ts,tsx}"], environment: "jsdom" }
});
