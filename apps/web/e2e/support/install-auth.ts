import { expect, type Page } from "@playwright/test";

/**
 * One install has one first account; every spec in the installer suite shares
 * it. The first one to run claims it (against a fresh release) and the rest
 * sign in, so the compose spec and the example spec do not race each other for
 * registration. Against an install that already has its account (a dev panel)
 * the sign-up page says so and the helper signs in instead.
 */
export const INSTALL_EMAIL = process.env.INSTALLER_EMAIL ?? "installer-e2e@example.com";
export const INSTALL_PASSWORD = process.env.INSTALLER_PASSWORD ?? "correct horse battery staple";
const INSTALL_NAME = "Install Owner";
const INSTALL_ORGANIZATION = process.env.INSTALLER_ORGANIZATION ?? "Install Team";

export async function signInToInstall(page: Page): Promise<void> {
  await page.goto("/sign-up");

  const signUpHeading = page.getByRole("heading", { name: "Create the first account." });
  const closedHeading = page.getByRole("heading", { name: "Registration is closed." });
  await expect(signUpHeading.or(closedHeading)).toBeVisible({ timeout: 60_000 });

  if (await signUpHeading.isVisible()) {
    const form = page.locator('form[data-hydrated="true"]');
    await expect(form).toBeVisible({ timeout: 60_000 });
    await form.getByLabel("Name", { exact: true }).fill(INSTALL_NAME);
    await form.getByLabel("Email").fill(INSTALL_EMAIL);
    await form.getByLabel("Password", { exact: true }).fill(INSTALL_PASSWORD);
    await form.getByLabel("Organization").fill(INSTALL_ORGANIZATION);
    await form.getByRole("button", { name: "Create account" }).click();
  } else {
    await page.getByRole("link", { name: "Sign in" }).click();
    const form = page.locator('form[data-hydrated="true"]');
    await expect(form).toBeVisible({ timeout: 60_000 });
    await form.getByLabel("Email").fill(INSTALL_EMAIL);
    await form.getByLabel("Password", { exact: true }).fill(INSTALL_PASSWORD);
    await form.getByRole("button", { name: "Sign in" }).click();
  }

  // The dashboard shell hydrates after the server-rendered heading, so the
  // account menu is the first proof the session is usable, not just stored.
  await expect(page.getByRole("button", { name: "Account menu" })).toHaveAttribute(
    "data-hydrated",
    "true",
    { timeout: 60_000 },
  );
}
