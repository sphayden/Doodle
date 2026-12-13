import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against the production build: the server serves apps/web/dist.
 * Timers are shortened through the server's DOODLE_* env overrides so a full
 * game fits in a test, while leaving enough time to draw and vote by hand.
 * PW_SYSTEM_CHROME=1 uses an installed Chrome (local boxes without the
 * Playwright download); CI uses Playwright's pinned Chromium.
 */
const port = Number(process.env.E2E_PORT ?? 4317);
const systemChrome = process.env.PW_SYSTEM_CHROME === "1";
const launchOptions = systemChrome
  ? { executablePath: process.env.PW_CHROME_PATH ?? "/usr/bin/google-chrome" }
  : {};

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    launchOptions,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    {
      name: "phone",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
      // Phone runs the DoD journey only; the rest is layout-independent.
      grep: /@phone/,
    },
  ],
  webServer: {
    command: "node apps/server/dist/main.js",
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: "test",
      PORT: String(port),
      HOST: "127.0.0.1",
      LOG_LEVEL: "warn",
      DOODLE_WORD_VOTE_MS: "6000",
      DOODLE_VOTE_CLOSE_BEAT_MS: "200",
      DOODLE_REVEAL_MS: "1500",
      DOODLE_DRAWING_MS: "30000",
      DOODLE_SUBMIT_GRACE_MS: "500",
      DOODLE_AWAY_DRAWER_WAIT_MS: "2000",
      DOODLE_VOTE_BASE_MS: "20000",
      DOODLE_RESULTS_MS: "4000",
      DOODLE_MOCK_JUDGE_DELAY_MS: "300",
      MOCK_JUDGE_SEED: "e2e",
      DOODLE_CREATE_PER_IP_CAPACITY: "500",
    },
  },
});
