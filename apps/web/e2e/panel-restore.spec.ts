import { expect, test } from "@playwright/test";
import { signInToInstall } from "./support/install-auth";

/**
 * Runs after the installer filled an empty host from a panel backup. The
 * account has to open it, and the key has to open a secret: the webhook secret
 * of the Compose application is stored encrypted and shown decrypted.
 */
test("a restored panel keeps its accounts, its applications and its secrets", async ({ page }) => {
  await signInToInstall(page);

  await page.goto("/applications");
  await page.getByRole("link", { name: "Compose Example" }).click();
  const secret = page
    .locator("dt", { hasText: "Secret" })
    .locator("xpath=following-sibling::dd[1]");
  await expect(secret).toContainText(/[0-9a-f]{64}/);

  await page.goto("/panel-backup");
  await expect(page.getByRole("heading", { name: "This install's own data" })).toBeVisible();
});
