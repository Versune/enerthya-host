import { expect, test } from "@playwright/test";

const EMAIL = `installer-${Date.now()}@example.com`;
const PASSWORD = "correct horse battery staple";
const ORGANIZATION = `Installer ${Date.now().toString(36)}`;

/**
 * Runs against the release the installer built and started, not a dev server.
 * The first account claims the install and the guided example goes through the
 * real worker, Docker build and health check.
 */
test("the first account deploys and opens the example", async ({ page }) => {
  await page.goto("/sign-up");
  await expect(page.locator('form[data-hydrated="true"]')).toBeVisible({ timeout: 120_000 });

  await page.getByLabel("Name", { exact: true }).fill("Installer Admin");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Organization").fill(ORGANIZATION);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: ORGANIZATION })).toBeVisible({
    timeout: 60_000,
  });

  await page.getByRole("button", { name: "Deploy example app" }).click();
  await expect(page.getByRole("link", { name: "Open example app" })).toBeVisible({
    timeout: 240_000,
  });

  await page.getByRole("link", { name: "Open example app" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to nginx!" })).toBeVisible({
    timeout: 30_000,
  });
});
