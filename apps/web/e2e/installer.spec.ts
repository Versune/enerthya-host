import { expect, test } from "@playwright/test";
import { signInToInstall } from "./support/install-auth";

/**
 * Runs against the release the installer built and started, not a dev server.
 * The guided example goes through the real worker, Docker build and health
 * check. The first account is claimed by whichever installer spec runs first
 * (see support/install-auth.ts); this one signs in when it already exists.
 */
test("the installed panel deploys and opens the example", async ({ page }) => {
  await signInToInstall(page);

  await page.getByRole("button", { name: "Deploy example app" }).click();
  await expect(page.getByRole("link", { name: "Open example app" })).toBeVisible({
    timeout: 240_000,
  });

  await page.getByRole("link", { name: "Open example app" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to nginx!" })).toBeVisible({
    timeout: 30_000,
  });
});
