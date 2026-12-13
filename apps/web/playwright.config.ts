import { defineConfig, devices } from "@playwright/test";

// Next 16's dev server treats 127.0.0.1 as a cross-origin dev client and refuses
// the HMR socket, which leaves the page unhydrated. localhost is the origin it
// advertises, so tests use the same one a developer does.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // The installer suite drives an installed panel (see
  // playwright.installer.config.ts), not this dev server.
  testIgnore: /(installer|compose-deploy|project-build|panel-restore)\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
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
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      // better-auth refuses to start without a secret. The suite expects a
      // migrated database (see the e2e job in CI, or `pnpm db:migrate` locally).
      BETTER_AUTH_SECRET: "e2e-secret-not-used-anywhere-else-0123456789",
      // 32 bytes, base64; only the test database ever sees what it encrypts.
      ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      BETTER_AUTH_URL: baseURL,
      // No Redis and no worker in the suite: an empty REDIS_URL keeps project
      // removal synchronous and turns every queue write into its recorded
      // failure path, instead of leaving rows waiting for a worker that the
      // test harness never starts.
      REDIS_URL: "",
      DATABASE_URL:
        process.env.E2E_DATABASE_URL ?? "postgres://enerthya:enerthya@127.0.0.1:5432/enerthya_e2e",
    },
  },
});
