import { defineConfig, devices } from "@playwright/test";

/**
 * Drives an installed panel instead of starting `next dev`. The installer-ci
 * job points INSTALLER_URL at the release that `install.sh` built and started.
 */
const baseURL = process.env.INSTALLER_URL ?? "http://127.0.0.1:8420";

export default defineConfig({
  testDir: "./e2e",
  testMatch: /installer\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: true,
  retries: 1,
  timeout: 300_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        launchOptions: { args: ["--no-sandbox"] },
      },
    },
  ],
});
