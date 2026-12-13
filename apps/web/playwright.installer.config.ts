import { defineConfig, devices } from "@playwright/test";

/**
 * Drives an installed panel instead of starting `next dev`. The installer-ci
 * job points INSTALLER_URL at the release that `install.sh` built and started.
 *
 * Two specs share one install and one account: the installer spec claims it
 * first, and the compose spec signs in after the example deployment. They run
 * as two invocations because the example card is only offered while the
 * organization has no deployments. The compose spec deploys the fixture stack
 * through a loopback smart-HTTP git server the config starts beside it.
 */
const baseURL = process.env.INSTALLER_URL ?? "http://127.0.0.1:8420";
const fixtureUrl = process.env.COMPOSE_FIXTURE_URL ?? "http://127.0.0.1:8931/compose-stack.git";
const fixturePort = new URL(fixtureUrl).port || "8931";

export default defineConfig({
  testDir: "./e2e",
  testMatch: /(installer|compose-deploy|panel-restore)\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 1,
  timeout: 300_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node e2e/support/compose-fixture-server.mjs",
      url: `http://127.0.0.1:${fixturePort}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { COMPOSE_FIXTURE_PORT: fixturePort },
    },
  ],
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
