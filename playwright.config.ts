import { defineConfig } from "@playwright/test";

// Uses the locally installed Google Chrome by default (no browser download).
// Set PW_CHANNEL="" to use Playwright's bundled Chromium after `npx playwright install chromium`.
const channel = process.env.PW_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:5174",
    viewport: { width: 1400, height: 800 },
    ...(channel ? { channel } : {}),
  },
  webServer: {
    command: "node scripts/dev.mjs",
    url: "http://127.0.0.1:5174",
    env: { PORT: "5174" },
    reuseExistingServer: !process.env.CI,
  },
});
