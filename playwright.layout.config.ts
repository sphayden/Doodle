import { defineConfig, devices } from "@playwright/test";

/**
 * Layout screenshot harness (not part of the e2e suite). Captures the drawing, voting and
 * results screens with four players and realistic strokes at three viewports:
 *   LAYOUT_SHOTS_DIR=/workspace/doodle-rebuild-shots/layouts/a PW_SYSTEM_CHROME=1 \
 *     pnpm exec playwright test -c playwright.layout.config.ts
 * Timers are long enough that the clock reads like a real round in the shots.
 */
const port = Number(process.env.E2E_PORT ?? 4331);
const systemChrome = process.env.PW_SYSTEM_CHROME === "1";
const launchOptions = systemChrome
  ? { executablePath: process.env.PW_CHROME_PATH ?? "/usr/bin/google-chrome" }
  : {};
const touch = { ...devices["Desktop Chrome"], hasTouch: true, isMobile: true };

export default defineConfig({
  testDir: "./e2e/layout",
  testMatch: "**/*.layout.ts",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}`, launchOptions },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { ...touch, viewport: { width: 390, height: 844 } } },
    { name: "landscape", use: { ...touch, viewport: { width: 844, height: 390 } } },
    { name: "landscape-small", use: { ...touch, viewport: { width: 667, height: 375 } } },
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
      DOODLE_DRAWING_MS: "90000",
      DOODLE_SUBMIT_GRACE_MS: "500",
      DOODLE_AWAY_DRAWER_WAIT_MS: "2000",
      DOODLE_VOTE_BASE_MS: "60000",
      DOODLE_RESULTS_MS: "20000",
      DOODLE_MOCK_JUDGE_DELAY_MS: process.env.LAYOUT_JUDGE_DELAY_MS ?? "300",
      ...(process.env.MOCK_JUDGE_HEALTH ? { MOCK_JUDGE_HEALTH: process.env.MOCK_JUDGE_HEALTH } : {}),
      MOCK_JUDGE_SEED: "e2e",
      DOODLE_CREATE_PER_IP_CAPACITY: "500",
    },
  },
});
