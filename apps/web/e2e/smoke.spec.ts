import { randomUUID } from "node:crypto";
import { generateAccessKey } from "@enerthya/core/access-key";
import {
  accessKeys,
  applications,
  backups,
  createDb,
  databases,
  environments,
  hostMetrics,
  members,
  organizations,
  projects,
  users,
} from "@enerthya/db";
import { expect, type Locator, type Page, test } from "@playwright/test";

const STAMP = Date.now().toString(36);
const NAME = "E2E Admin";
const EMAIL = `e2e-${STAMP}@example.com`;
const PASSWORD = "correct horse battery staple";
const ORGANIZATION = `E2E Team ${STAMP}`;

/** A click before React hydrates is a native submit and reloads the page.
 * The first compile of a route in development can take longer than the default
 * five seconds, and a hydration wait that is too short fails the test, not the
 * page. */
async function waitForHydration(page: Page) {
  await expect(page.locator('form[data-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
}

/** The page inside the shell streams in and hydrates after it. A press in between
 * is lost, so opening a page here ends when its buttons answer: React leaves its
 * props on a node once it does. */
function openWhenListening(page: Page) {
  const listening = () =>
    page.waitForFunction(
      () =>
        [...document.querySelectorAll("#main button")].every((button) =>
          Object.keys(button).some((key) => key.startsWith("__reactProps")),
        ),
      undefined,
      { timeout: 20_000 },
    );
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  page.goto = async (...args) => {
    const response = await goto(...args);
    await listening();
    return response;
  };
  page.reload = async (...args) => {
    const response = await reload(...args);
    await listening();
    return response;
  };
}

/** Every test gets a fresh context, so each signed-in test signs in itself. */
async function signIn(page: Page) {
  await page.goto("/sign-in");
  await waitForHydration(page);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(ORGANIZATION);
  // The dashboard shell hydrates after the server-rendered heading. Wait for
  // the account menu to be interactive before a test clicks it.
  await expect(page.getByRole("button", { name: "Account menu" })).toHaveAttribute(
    "data-hydrated",
    "true",
    { timeout: 20_000 },
  );
}

/** The database the dev server under test uses; see playwright.config.ts. */
function suiteDatabase() {
  return createDb(
    process.env.E2E_DATABASE_URL ?? "postgres://enerthya:enerthya@127.0.0.1:5432/enerthya_e2e",
  );
}

test.describe
  .serial("accounts", () => {
    test.beforeEach(({ page }) => openWhenListening(page));

    // A retry runs the whole group again, and its first step signs up the first
    // account. The failed attempt already created one, which closes
    // registration, so without this no retry could ever pass.
    test.beforeAll(async () => {
      if (test.info().retry === 0) return;
      const db = suiteDatabase();
      try {
        await db.delete(organizations);
        await db.delete(users);
      } finally {
        await db.$client.end();
      }
    });

    test("an anonymous visitor lands on sign-in", async ({ page }) => {
      await page.goto("/");

      await expect(page).toHaveURL(/\/sign-in$/);
      await expect(page.getByRole("heading", { name: "Sign in to this install." })).toBeVisible();
    });

    test("sign-up creates the account and its organization", async ({ page }) => {
      await page.goto("/sign-up");
      await waitForHydration(page);

      await page.getByLabel("Name", { exact: true }).fill(NAME);
      await page.getByLabel("Email").fill(EMAIL);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByLabel("Organization").fill(ORGANIZATION);
      await page.getByRole("button", { name: "Create account" }).click();

      // The first visit to the dashboard compiles it. A retry cannot help here:
      // the account exists by then and registration is closed.
      await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
        ORGANIZATION,
      );
      await expect(page.getByRole("button", { name: "Account menu" })).toContainText(NAME);
    });

    test("signing out ends the session", async ({ page }) => {
      await signIn(page);

      await page.getByRole("button", { name: "Account menu" }).click();
      await page.getByRole("menuitem", { name: "Sign out" }).click();
      await expect(page).toHaveURL(/\/sign-in$/);
    });

    test("a wrong password is refused", async ({ page }) => {
      await page.goto("/sign-in");
      await waitForHydration(page);
      await page.getByLabel("Email").fill(EMAIL);
      await page.getByLabel("Password", { exact: true }).fill("this is not the password");
      await page.getByRole("button", { name: "Sign in" }).click();

      await expect(page.getByText("The panel refused the request.")).toBeVisible();
      await expect(page).toHaveURL(/\/sign-in$/);
    });

    test("the right password signs in again", async ({ page }) => {
      await signIn(page);
    });

    test("the shell moves between the workspace sections", async ({ page }) => {
      await signIn(page);

      await page.getByRole("link", { name: "Servers" }).click();
      await expect(page).toHaveURL(/\/servers$/);
      await expect(page.getByRole("heading", { name: "1 server." })).toBeVisible();
      await expect(page.getByText("This machine")).toBeVisible();
      await expect(page.getByText("Locked")).toBeVisible();

      await page.getByRole("link", { name: "Projects" }).click();
      await expect(page).toHaveURL(/\/projects$/);
      await expect(page.getByRole("heading", { name: "0 projects." })).toBeVisible();

      await page.getByRole("link", { name: "Deployments" }).click();
      await expect(page).toHaveURL(/\/deployments$/);
      await expect(page.getByRole("heading", { name: "Nothing has been deployed." })).toBeVisible();
    });

    test("workspace navigation fits the viewport and works by keyboard", async ({ page }) => {
      await signIn(page);
      const navigation = page.getByRole("navigation", { name: "Dashboard" });
      const links = navigation.getByRole("link");
      const menu = page.getByRole("button", { name: "Menu", exact: true });

      for (const width of [375, 390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        // A narrow screen folds the navigation behind the menu button.
        const folded = width < 860;
        if (folded) {
          await expect(navigation).toBeHidden();
          await menu.click();
        }
        await expect(navigation).toBeInViewport();
        const fit = await links.evaluateAll((items) => {
          const { clientWidth, scrollWidth } = document.documentElement;
          return (
            scrollWidth <= clientWidth &&
            items.every((item) => {
              const { left, right } = item.getBoundingClientRect();
              return left >= 0 && right <= clientWidth;
            })
          );
        });
        expect(fit, `The dashboard and its navigation fit at ${width}px`).toBe(true);
        if (folded) {
          await page.keyboard.press("Escape");
          await expect(navigation).toBeHidden();
          await expect(menu).toBeFocused();
        }
      }

      await page.setViewportSize({ width: 375, height: 844 });
      await menu.focus();
      await page.keyboard.press("Enter");
      await expect(navigation).toBeVisible();
      const members = navigation.getByRole("link", { name: "Members" });
      await members.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/members$/);
      // Arriving folds the menu again; opened once more, it marks the new place.
      await expect(navigation).toBeHidden();
      await menu.focus();
      await page.keyboard.press("Enter");
      await expect(members).toHaveAttribute("aria-current", "page");
    });

    test("an invitation link creates the account and joins the organization", async ({
      page,
      browser,
      baseURL,
    }) => {
      const invited = `invited-${STAMP}@example.com`;
      await signIn(page);
      await page.goto("/members");
      const link = page.getByLabel(`Invitation link for ${invited}`);
      await expect(async () => {
        await page.getByLabel("Address").fill(invited);
        await page.getByRole("button", { name: "Invite", exact: true }).click();
        await expect(link).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 30_000 });
      const url = await link.inputValue();

      const context = await browser.newContext({ baseURL });
      try {
        // The address alone does not open registration.
        const refused = await context.request.post("/api/auth/sign-up/email", {
          headers: { origin: baseURL ?? "" },
          data: { name: "Guesser", email: invited, password: PASSWORD },
        });
        expect(refused.status()).toBe(403);

        const guest = await context.newPage();
        await guest.goto(url);
        await expect(guest.getByRole("heading", { name: `Join ${ORGANIZATION}.` })).toBeVisible();
        await guest.waitForLoadState("networkidle");
        await guest.getByLabel("Your name").fill("Invited Member");
        await guest.getByLabel("Password").fill(PASSWORD);
        await guest.getByRole("button", { name: "Create account and join" }).click();
        // "Join <organization>." also contains the name, so wait for the page.
        await expect(guest).toHaveURL(`${baseURL}/`, { timeout: 30_000 });
        await expect(guest.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
          ORGANIZATION,
        );
        await expect(guest.getByRole("button", { name: "Account menu" })).toContainText(
          "Invited Member",
        );

        // A member without write access never sees invitation links.
        await guest.goto("/members");
        // Scoped to the page: while it streams, a hidden copy exists outside it.
        await expect(guest.locator("#main").getByText(invited)).toBeVisible();
        await expect(guest.getByLabel(/^Invitation link for/)).toHaveCount(0);
      } finally {
        await context.close();
      }
    });

    test("an unavailable deploy worker leaves the first-deploy example untouched", async ({
      page,
    }) => {
      await signIn(page);

      await page.getByRole("button", { name: "Deploy example app" }).click();
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: /Set REDIS_URL|The deploy worker did not answer/ }),
      ).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole("link", { name: "Open example app" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Deploy example app" })).toBeEnabled();

      await page.goto("/projects");
      await expect(page.getByRole("heading", { name: "0 projects." })).toBeVisible();
    });

    test("a server can be added and removed", async ({ page }) => {
      await signIn(page);
      await page.goto("/servers");

      await page.locator("#main").getByRole("button", { name: "Add a server" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.locator('form[data-hydrated="true"]')).toBeVisible();

      await dialog.getByLabel("Name", { exact: true }).fill("E2E Box");
      await dialog.getByLabel("Host", { exact: true }).fill("e2e.example.com");
      await dialog.getByLabel("Port").fill("2222");
      await dialog.getByLabel("SSH user").fill("deploy");
      await dialog
        .getByLabel("Private key")
        .fill("-----BEGIN OPENSSH PRIVATE KEY-----\ntest\n-----END-----");
      await dialog.getByRole("button", { name: "Add server" }).click();
      await expect(dialog).toBeHidden();

      const row = page.locator("#main .server", { hasText: "E2E Box" });
      await expect(row).toBeVisible();
      await expect(row).toContainText("deploy@e2e.example.com:2222");
      await expect(row).toContainText("host key not pinned");

      // It takes two ports of that machine, so it asks, and only a tested one may.
      page.on("dialog", (dialog) => dialog.accept());
      await row.getByRole("button", { name: "Serve domains" }).click();
      await expect(row.getByRole("alert")).toContainText("Test E2E Box first.");

      const db = suiteDatabase();
      try {
        // The machine the panel runs on is locked: the API refuses to drop it.
        const rows =
          (await db.$client`select id from server where is_local = true limit 1`) as Array<{
            id: string;
          }>;
        const locked = await page.request.delete(`/api/servers/${rows[0]?.id}`);
        expect(locked.status()).toBe(409);
        expect(((await locked.json()) as { error?: string }).error).toContain("cannot be removed");

        await db.$client`update server set status = 'ready' where name = 'E2E Box'`;
        await row.getByRole("button", { name: "Serve domains" }).click();
        await expect(row).toContainText("Starting its proxy…");
        // No worker in this suite: what it would record is written here.
        await db.$client`update server set proxy_error = 'Port 80 is already in use on this server.' where name = 'E2E Box'`;
        await page.reload();
        await expect(row).toContainText("Domains: Port 80 is already in use on this server.");

        // Removing the row now would leave the proxy there with the ports.
        await row.getByRole("button", { name: "Remove" }).click();
        await expect(row.getByRole("alert")).toContainText("E2E Box still serves domains.");
        await row.getByRole("button", { name: "Stop serving domains" }).click();
        await expect(row).toContainText("Removing its proxy.");
        await db.$client`update server set proxy_installed = false where name = 'E2E Box'`;
      } finally {
        await db.$client.end();
      }
      await row.getByRole("button", { name: "Remove" }).click();
      await expect(page.getByText("E2E Box")).toHaveCount(0);
    });

    test("a refused form names the field, marks it and takes the focus there", async ({ page }) => {
      await signIn(page);
      const open = async (path: string, trigger: string) => {
        await page.goto(path);
        await page.locator("#main").getByRole("button", { name: trigger }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.locator('form[data-hydrated="true"]')).toBeVisible();
        return dialog;
      };
      const refused = async (field: Locator, message: string) => {
        await expect(field).toBeFocused();
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(field).toHaveAccessibleDescription(new RegExp(`^${message}`));
      };

      const server = await open("/servers", "Add a server");
      await server.getByRole("button", { name: "Add server" }).click();
      await refused(server.getByLabel("Name", { exact: true }), "Name: Use at least 2 characters.");
      const key = server.getByLabel("Private key");
      await expect(key).toHaveAttribute("aria-invalid", "true");
      await expect(key).toHaveAccessibleDescription(
        /^Private key: Paste the private key for this server\. Required: a remote server/,
      );
      // What was right carries no mark, and a corrected field loses its own.
      await expect(server.getByLabel("SSH user")).not.toHaveAttribute("aria-invalid");
      await server.getByLabel("Name", { exact: true }).fill("Edge");
      await server.getByLabel("Name", { exact: true }).press("Enter");
      const host = server.getByLabel("Host", { exact: true });
      await refused(host, "Host: Enter a hostname or IP address.");
      await expect(server.getByLabel("Name", { exact: true })).not.toHaveAttribute("aria-invalid");

      const project = await open("/projects", "Create a project");
      await project.getByRole("button", { name: "Create project" }).click();
      await refused(project.getByLabel("Name"), "Name: Use at least 2 characters.");

      const storage = await open("/storage", "Add a storage provider");
      await storage.getByLabel("Name").fill("Backups");
      await storage.getByRole("button", { name: "Add storage provider" }).click();
      await refused(storage.getByLabel("Endpoint"), "Endpoint: Enter the endpoint URL.");

      const channel = await open("/notifications", "Add a channel");
      await channel.getByLabel("Name").fill("ops");
      await channel.getByRole("button", { name: "Add channel" }).click();
      await refused(
        channel.getByLabel("Discord webhook URL"),
        "Discord webhook URL: Enter the full webhook URL.",
      );
    });

    test("a notification channel hears only what it was asked to", async ({ page }) => {
      await signIn(page);
      await page.goto("/notifications");
      await page.getByText("Add a channel").click();
      const form = page.locator('form[data-hydrated="true"]');
      await form.getByLabel("Name").fill("ops-alerts");
      await form.getByLabel("Discord webhook URL").fill("https://example.com/hook");
      await expect(form.getByRole("checkbox")).toHaveCount(6);
      for (const event of await form.getByRole("checkbox").all()) await event.uncheck();
      await form.getByRole("button", { name: "Add channel" }).click();
      await expect(form.getByRole("alert")).toContainText("Choose at least one event.");

      await form.getByLabel("Failed backups").check();
      await form.getByLabel("Domains that stop working").check();
      await form.getByRole("button", { name: "Add channel" }).click();
      const row = page.locator("#main .project", { hasText: "ops-alerts" });
      await expect(row).toContainText("discord · Failed backups, Domains that stop working");

      // A channel from before an event existed can be told about it.
      await row.getByRole("button", { name: "Change what ops-alerts reports" }).click();
      await row.getByLabel("Applications that stop").check();
      await row.getByLabel("Failed backups").uncheck();
      await row.getByRole("button", { name: "Save" }).click();
      await expect(row).toContainText(
        "discord · Applications that stop, Domains that stop working",
      );
      await row.getByRole("button", { name: "Remove" }).click();
      await expect(row).toHaveCount(0);
    });

    test("an assistant reads with a key, and stops when the key does", async ({ page }) => {
      await signIn(page);
      await page.goto("/access-keys");
      await page.locator("#main").getByRole("button", { name: "Create a key" }).click();
      const form = page.locator('form[data-hydrated="true"]');
      await expect(form).toContainText("Logs are read as they were written.");
      await form.getByRole("button", { name: "Create key" }).click();
      await expect(form.getByRole("alert")).toContainText("Use at least 2 characters.");
      await form.getByLabel("Name").fill("laptop");
      await form.getByLabel("Works for").selectOption("7 days");
      await form.getByRole("button", { name: "Create key" }).click();

      await expect(page.getByRole("heading", { name: "Copy the key now." })).toBeFocused();
      const key = (await page.locator("code", { hasText: /^enerthya_/ }).textContent()) ?? "";
      const call = (token: string, name: string, args: Record<string, unknown> = {}) =>
        fetch(new URL("/api/mcp", page.url()), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });

      const db = suiteDatabase();
      const suffix = randomUUID();
      try {
        // The same question about another organization's project finds nothing.
        await db
          .insert(organizations)
          .values({ id: `o-${suffix}`, name: "Other", slug: `other-${suffix}` });
        await db.insert(projects).values({
          id: `p-${suffix}`,
          organizationId: `o-${suffix}`,
          name: "Theirs",
          slug: "theirs",
        });
        await db.insert(environments).values({
          id: `e-${suffix}`,
          projectId: `p-${suffix}`,
          name: "Production",
          slug: "production",
          kind: "production",
        });
        await db.insert(databases).values({
          id: `d-${suffix}`,
          environmentId: `e-${suffix}`,
          name: "their-db",
          engine: "postgres",
          version: "17",
          port: 5432,
          volumeName: `v-${suffix}`,
          credentialsEncrypted: "unused",
        });
        await db.insert(applications).values({
          id: `a-${suffix}`,
          environmentId: `e-${suffix}`,
          name: "Theirs",
          slug: "theirs",
          sourceType: "image",
          dockerImage: "nginx:1.28-alpine",
        });
        const listed = await call(key, "list_databases");
        expect(listed.status).toBe(200);
        expect(await listed.text()).not.toContain("their-db");
        const foreign = await call(key, "list_backups", { database_id: `d-${suffix}` });
        expect(await foreign.text()).toContain("There is no database with this id.");

        // Shown once: the page that lists it only knows its last characters.
        await page.reload();
        const row = page.locator("#main .project", { hasText: "laptop" });
        await expect(row).toContainText(`ends in ${key.slice(-4)}`);
        await expect(row).toContainText("used less than a minute ago");
        expect(await page.content()).not.toContain(key);

        await db.$client`update access_key set expires_at = now() - interval '1 minute' where hint = ${key.slice(-4)}`;
        expect((await call(key, "list_databases")).status).toBe(401);
        await page.reload();
        await expect(row).toContainText("expired");

        // Leaving the organization takes the person's keys along.
        await db
          .insert(users)
          .values({ id: `u-${suffix}`, name: "Guest", email: `${suffix}@example.com` });
        await db
          .insert(members)
          .values({ id: `m-${suffix}`, organizationId: `o-${suffix}`, userId: `u-${suffix}` });
        const guest = generateAccessKey();
        await db.insert(accessKeys).values({
          id: `k-${suffix}`,
          memberId: `m-${suffix}`,
          name: "guest",
          keyHash: guest.hash,
          hint: guest.hint,
          expiresAt: new Date(Date.now() + 60_000),
        });
        expect(await (await call(guest.key, "list_databases")).text()).toContain("their-db");
        await db.$client`delete from member where id = ${`m-${suffix}`}`;
        expect((await call(guest.key, "list_databases")).status).toBe(401);

        page.once("dialog", (dialog) => dialog.accept());
        await row.getByRole("button", { name: "Remove laptop" }).click();
        await expect(row).toHaveCount(0);

        // Acting is a permission of its own, off until somebody asks for it.
        await page.locator("#main").getByRole("button", { name: "Create a key" }).click();
        await form.getByLabel("Name").fill("releases");
        await expect(form.getByLabel("Can deploy and roll back")).not.toBeChecked();
        await form.getByLabel("Can deploy and roll back").check();
        await expect(form).toContainText("The assistant can replace what is running");
        await form.getByRole("button", { name: "Create key" }).click();
        await expect(page.getByRole("heading", { name: "Copy the key now." })).toBeFocused();
        const acting = (await page.locator("code", { hasText: /^enerthya_/ }).textContent()) ?? "";
        const releases = page.locator("#main .project", { hasText: "releases" });
        await expect(releases).toContainText("can deploy");
        const theirs = await call(acting, "deploy_application", { application_id: `a-${suffix}` });
        expect(await theirs.text()).toContain("There is no application with this id.");
      } finally {
        await db.$client`delete from organization where id = ${`o-${suffix}`}`;
        await db.$client`delete from "user" where id = ${`u-${suffix}`}`;
        await db.$client.end();
      }
    });

    test("something that is not there keeps the navigation around it", async ({ page }) => {
      await signIn(page);
      await page.goto("/applications/no-such-application");
      await expect(
        page.getByRole("heading", { name: "Nothing was found at this address." }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Notifications" })).toBeVisible();
    });

    test("a project is born with production and staging", async ({ page }) => {
      await signIn(page);
      await page.goto("/projects");
      await page.getByRole("heading", { name: "0 projects." }).waitFor();
      await page.locator("#main").getByRole("button", { name: "Create a project" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.locator('form[data-hydrated="true"]')).toBeVisible();

      await dialog.getByLabel("Name", { exact: true }).fill("E2E Project");
      await dialog.getByRole("button", { name: "Create project" }).click();
      await expect(dialog).toBeHidden();

      const row = page.locator("#main .project", { hasText: "E2E Project" });
      await expect(row).toBeVisible();
      await expect(row.locator(".env-chip")).toHaveText(["production", "staging"]);

      await row.getByRole("button", { name: "Remove" }).click();
      await expect(page.getByText("E2E Project")).toHaveCount(0);
    });

    test("an application is created inside an environment", async ({ page }) => {
      await signIn(page);

      await page.goto("/projects");
      // The route can stream its fallback and its content while the dev server
      // recompiles, which leaves two copies of the button in the DOM long
      // enough for a strict locator to fail. Wait for the page's own heading
      // and click the one inside #main.
      await page.getByRole("heading", { name: "0 projects." }).waitFor();
      await page.locator("#main").getByRole("button", { name: "Create a project" }).click();
      const projectDialog = page.getByRole("dialog");
      await expect(projectDialog.locator('form[data-hydrated="true"]')).toBeVisible();
      await projectDialog.getByLabel("Name", { exact: true }).fill("App Project");
      await projectDialog.getByRole("button", { name: "Create project" }).click();
      await expect(projectDialog).toBeHidden();
      await expect(page.getByText("App Project")).toBeVisible();

      await page.goto("/applications");
      await page.getByRole("heading", { name: /applications?\.$/ }).waitFor();
      await page.locator("#main").getByRole("button", { name: "Create an application" }).click();
      const applicationDialog = page.getByRole("dialog");
      await expect(applicationDialog.locator('form[data-hydrated="true"]')).toBeVisible();

      await applicationDialog.getByLabel("Name", { exact: true }).fill("E2E App");
      await applicationDialog
        .getByLabel("Environment")
        .selectOption({ label: "App Project · production" });
      await applicationDialog.getByLabel("Repository").fill("https://github.com/example/app");
      await applicationDialog.getByRole("button", { name: "Create application" }).click();
      await expect(applicationDialog).toBeHidden();

      const row = page.locator("#main .project", { hasText: "E2E App" });
      await expect(row).toBeVisible();
      await expect(row).toContainText("example/app");

      const application = await row.getByRole("link", { name: "E2E App" }).getAttribute("href");

      // Settings can change after creation, and survive a reload.
      await page.goto(application ?? "/applications");
      // While a page streams in, a hidden copy exists outside #main.
      await page.locator("#main").getByRole("button", { name: "Edit settings" }).click();
      const settings = page.getByRole("dialog");
      await expect(settings.locator('form[data-hydrated="true"]')).toBeVisible();
      await settings.getByLabel("Branch").fill("release");
      await settings.getByLabel("Port").fill("8080");
      await settings.getByLabel("Health check path").fill("/health");
      await settings.getByLabel("Data folders").fill("/app/data");
      await settings.getByLabel("Memory (MB)").fill("2048");
      await settings.getByLabel("CPUs").fill("1.5");
      await settings.getByRole("button", { name: "Save settings" }).click();
      await expect(settings).toBeHidden();
      await page.reload();
      await expect(page.locator(".page__lede").first()).toContainText("release");
      await expect(page.locator(".page__lede").first()).toContainText(":8080");
      await expect(page.locator(".page__lede").first()).toContainText("2 GB · 1.5 CPUs");
      await page.locator("#main").getByRole("button", { name: "Edit settings" }).click();
      const reopened = page.getByRole("dialog");
      await expect(reopened.getByLabel("Health check path")).toHaveValue("/health");
      await expect(reopened.getByLabel("Data folders")).toHaveValue("/app/data");

      // A queue failure also records a deployment and must fit on the Overview.
      const deployment = await page.request.post(`/api${application}/deploy`);
      expect([202, 503]).toContain(deployment.status());
      const desktop = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/");
      const recentDeployment = page.getByRole("link", { name: /E2E App/ });
      await expect(recentDeployment).toBeVisible();
      const statusFits = await recentDeployment.locator(".status-dot__label").evaluate((label) => {
        const row = label.closest("a");
        return (
          row !== null && label.getBoundingClientRect().right <= row.getBoundingClientRect().right
        );
      });
      expect(statusFits).toBe(true);
      await recentDeployment.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/deployments\/[^/?#]+$/);
      await expect(page.getByRole("heading", { name: "E2E App" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Deployment log" })).toBeVisible();
      await page.getByRole("link", { name: "Deployment history" }).click();
      await page
        .getByLabel("Application")
        .selectOption({ label: "E2E App · App Project · production" });
      await page.getByLabel("Environment").selectOption("production");
      await page
        .getByLabel("Status")
        .selectOption(deployment.status() === 503 ? "failed" : "queued");
      await page.getByRole("button", { name: "Apply filters" }).click();
      const filtered = page.getByRole("list", { name: "Deployment attempts" });
      await expect(filtered.getByRole("link")).toHaveCount(1);
      const detailLink = filtered.getByRole("link", { name: /E2E App/ });
      await expect(detailLink).toHaveCount(1);
      const detailHref = await detailLink.getAttribute("href");
      await page.goto(detailHref ?? "/deployments");
      if (deployment.status() === 503) {
        await expect(page.getByRole("heading", { name: "Failure reason" })).toBeVisible({
          timeout: 20_000,
        });
        // The panel shows the queue failure twice — inline and in the summary —
        // so the locator has to say which one it means.
        await expect(page.getByText(/could not be queued/).first()).toBeVisible({
          timeout: 20_000,
        });
      }
      await page.getByRole("link", { name: "Deployment history" }).click();
      await expect(page.getByLabel("Environment")).toHaveValue("production");
      await page.getByLabel("Environment").selectOption("");
      await page.getByLabel("Status").selectOption("running");
      await page.getByRole("button", { name: "Apply filters" }).click();
      await expect(page.getByRole("heading", { name: "No matching deployments" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Clear" })).toBeVisible();
      // The client transition can race the dev router. Load the unfiltered
      // history directly and assert the row is back.
      await page.goto("/deployments");
      await expect(filtered.getByRole("link", { name: /E2E App/ })).toBeVisible({
        timeout: 20_000,
      });
      if (desktop) await page.setViewportSize(desktop);
      await page.goto("/applications");

      // A project with something in it is not removed by one press: it says what
      // goes away and wants its name written.
      await page.goto("/projects");
      const holder = page.locator(".project", { hasText: "App Project" });
      await holder.getByRole("button", { name: "Remove" }).click();
      await expect(holder.getByRole("button", { name: "Cancel" })).toBeFocused();
      await expect(holder).toContainText("E2E App stops now.");
      await expect(holder.getByRole("button", { name: "Remove project" })).toBeDisabled();
      await holder.getByLabel("Type App Project to confirm").fill("App Project");
      await expect(holder.getByRole("button", { name: "Remove project" })).toBeEnabled();
      await holder.getByRole("button", { name: "Cancel" }).click();

      // Nor is an application, whether it keeps data or not.
      const routed = suiteDatabase();
      try {
        await routed.$client`update application set data_paths = null where name = 'E2E App'`;
        await routed.$client`insert into domain (id, application_id, hostname) select 'e2e-domain', id, 'shop.example.com' from application where name = 'E2E App'`;
        await page.goto("/applications");
        await row.getByRole("button", { name: "Remove" }).click();
        await expect(row).toContainText("It stops now, and shop.example.com stops answering.");
        await expect(row.getByRole("checkbox")).toHaveCount(0);
        await row.getByRole("button", { name: "Cancel" }).click();

        await row.getByRole("link", { name: "E2E App" }).click();
        const domainRow = page.locator("li", { hasText: "shop.example.com" });
        await domainRow.getByRole("button", { name: "Remove" }).click();
        await domainRow.getByRole("button", { name: "Remove domain" }).click();
        await expect(domainRow).toHaveCount(0);
        await routed.$client`update application set data_paths = '["/app/data"]'::jsonb where name = 'E2E App'`;
      } finally {
        await routed.$client.end();
      }
      await page.goto("/applications");

      // It keeps data, so removing it also asks about that, and keeps it by default.
      await row.getByRole("button", { name: "Remove" }).click();
      await expect(row.getByRole("checkbox", { name: /Also delete its data/ })).not.toBeChecked();
      await row.getByRole("button", { name: "Cancel" }).click();
      await row.getByRole("button", { name: "Remove" }).click();
      await row.getByRole("button", { name: "Remove application" }).click();
      await expect(page.getByText("E2E App")).toHaveCount(0);

      // Leave the account with no projects so later tests see the empty state.
      await page.goto("/projects");
      const project = page.locator(".project", { hasText: "App Project" });
      await project.getByRole("button", { name: "Remove" }).click();
      await expect(page.getByText("App Project")).toHaveCount(0);
    });

    test("the command palette navigates with the keyboard", async ({ page }) => {
      await signIn(page);

      const trigger = page.locator('button[aria-label="Search the panel"][data-hydrated="true"]');
      await expect(trigger).toBeVisible();
      await trigger.click();
      const palette = page.getByRole("dialog", { name: "Command palette" });
      await expect(palette).toBeVisible();

      await page.getByLabel("Go to").fill("Projects");
      await page.keyboard.press("Enter");

      await expect(page).toHaveURL(/\/projects$/);
      await expect(page.getByRole("heading", { name: "0 projects." })).toBeVisible();
    });

    test("backup history is paginated per database and scoped to its organization", async ({
      page,
    }) => {
      const db = suiteDatabase();
      const newestDatabaseId = randomUUID();
      const otherDatabaseId = randomUUID();
      const emptyDatabaseId = randomUUID();
      const privateDatabaseId = randomUUID();
      const checksum = `sha256 ${"a".repeat(64)}; 2 tables restored`;
      try {
        const owner = await db.query.organizations.findFirst({
          where: (table, { eq }) => eq(table.name, ORGANIZATION),
        });
        if (!owner) throw new Error("The test organization was not created");

        const privateOrganizationId = randomUUID();
        await db.insert(organizations).values({
          id: privateOrganizationId,
          name: "Private recovery workspace",
          slug: privateOrganizationId,
        });
        const environmentIds = [];
        for (const organizationId of [owner.id, privateOrganizationId]) {
          const projectId = randomUUID();
          const environmentId = randomUUID();
          await db.insert(projects).values({
            id: projectId,
            organizationId,
            name: "Recovery test project",
            slug: projectId,
          });
          await db.insert(environments).values({
            id: environmentId,
            projectId,
            name: "Production",
            slug: "production",
          });
          environmentIds.push(environmentId);
        }

        await db.insert(databases).values(
          [
            {
              id: newestDatabaseId,
              name: "Backup history database",
              environmentId: environmentIds[0],
            },
            {
              id: otherDatabaseId,
              name: "Older backup database",
              environmentId: environmentIds[0],
            },
            {
              id: emptyDatabaseId,
              name: "Empty backup database",
              environmentId: environmentIds[0],
            },
            {
              id: privateDatabaseId,
              name: "Private backup database",
              environmentId: environmentIds[1],
            },
          ].map((row) => ({
            ...row,
            engine: "postgres" as const,
            version: "17",
            port: 0,
            volumeName: row.id,
            credentialsEncrypted: "unused-test-value",
          })),
        );
        const oldDate = new Date("2026-01-01T10:00:00Z");
        await db.insert(backups).values([
          ...Array.from({ length: 21 }, (_, index) => ({
            id: randomUUID(),
            databaseId: newestDatabaseId,
            status: "succeeded" as const,
            destination: "r2" as const,
            createdAt: new Date(Date.UTC(2026, 0, index + 2, 10)),
            verifiedAt: new Date(Date.UTC(2026, 0, index + 2, 11)),
            error: checksum,
          })),
          {
            id: randomUUID(),
            databaseId: newestDatabaseId,
            status: "failed",
            createdAt: new Date("2026-01-31T10:00:00Z"),
            error: "The verification container failed.",
          },
          {
            id: randomUUID(),
            databaseId: otherDatabaseId,
            status: "succeeded",
            destination: "local",
            createdAt: oldDate,
            verifiedAt: oldDate,
          },
          {
            id: randomUUID(),
            databaseId: privateDatabaseId,
            createdAt: oldDate,
            error: "Private backup diagnostic",
          },
        ]);
      } finally {
        await db.$client.end();
      }

      await signIn(page);
      await page.goto("/databases");
      // The page keeps a hidden copy of its markup while streaming; stay in #main.
      const main = page.locator("#main");
      const olderDatabase = main.getByRole("listitem").filter({ hasText: "Older backup database" });
      await expect(olderDatabase).toContainText("last backup: succeeded · verified");
      await olderDatabase
        .getByRole("link", { name: "Backup history for Older backup database" })
        .click();
      // The first visit compiles the route on the dev server; give it more than the default.
      await expect(main.getByRole("heading", { name: "Older backup database" })).toBeVisible({
        timeout: 30_000,
      });
      await expect(main.getByRole("list", { name: "Backup records" })).toContainText(
        "Local storage",
      );
      await main.getByRole("link", { name: "All databases" }).click();
      await main.getByRole("link", { name: "Backup history for Empty backup database" }).click();
      await expect(main.getByText("No backups yet")).toBeVisible({ timeout: 30_000 });
      await main.getByRole("link", { name: "All databases" }).click();
      const historyLink = main.getByRole("link", {
        name: "Backup history for Backup history database",
      });
      await historyLink.focus();
      await page.keyboard.press("Enter");
      await expect(main.getByRole("heading", { name: "Backup history database" })).toBeVisible({
        timeout: 30_000,
      });

      const records = main.getByRole("list", { name: "Backup records" }).getByRole("listitem");
      await expect(records).toHaveCount(20);
      await expect(records.first()).toContainText("The verification container failed.");
      await expect(records.nth(1)).toContainText("Restore verified");
      await expect(records.nth(1)).toContainText("R2");
      await expect(records.nth(1)).toContainText(checksum);
      await expect(records.nth(1).locator("time").first()).toHaveAttribute(
        "datetime",
        "2026-01-22T10:00:00.000Z",
      );

      for (const width of [375, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        const fits = await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        );
        expect(fits, `Backup records fit at ${width}px`).toBe(true);
      }
      await main.getByRole("link", { name: "Older backups" }).click();
      await expect(records).toHaveCount(2);
      await expect(main.getByRole("link", { name: "Older backups" })).toHaveCount(0);
      await main.getByRole("link", { name: "Newer backups" }).click();
      await expect(records).toHaveCount(20);

      await page.goto(`/databases/${privateDatabaseId}/backups`);
      await expect(
        page.getByRole("heading", { name: "Nothing was found at this address." }),
      ).toBeVisible();
      await expect(page.getByText("Private backup diagnostic")).toHaveCount(0);
    });

    test("a spike from days ago is still on the overview", async ({ page }) => {
      const db = suiteDatabase();
      const minute = Math.floor(Date.now() / 60_000) * 60_000;
      const threeDaysAgo = new Date(minute - 3 * 86_400_000);
      const samples = [
        { at: new Date(minute), cpuPercent: 4 },
        { at: new Date(threeDaysAgo.getTime() + 60_000), cpuPercent: 2 },
        { at: threeDaysAgo, cpuPercent: 91 },
      ].map((sample) => ({ ...sample, memoryUsed: 2 * 1024 ** 3, memoryLimit: 8 * 1024 ** 3 }));
      try {
        await db.insert(hostMetrics).values(samples).onConflictDoNothing();
        await signIn(page);
        const ranges = page.getByRole("group", { name: "Time range" });
        // No worker runs in this suite; the history must not depend on one.
        await expect(page.getByText("The worker did not answer.")).toBeVisible({ timeout: 20_000 });
        await expect(
          page.getByRole("img", { name: /^CPU, last 1 hour: highest 4% / }),
        ).toBeVisible();
        await ranges.getByRole("button", { name: "7 days" }).click();
        await expect(ranges.getByRole("button", { name: "7 days" })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expect(
          page.getByRole("img", { name: /^CPU, last 7 days: highest 91% / }),
        ).toBeVisible();
        await expect(
          page.getByRole("img", { name: /^Memory, last 7 days: highest 2.0 GB / }),
        ).toBeVisible();
        expect((await page.request.get("/api/host/metrics?range=1y")).status()).toBe(400);
        expect((await page.request.get("/api/applications/any/metrics")).status()).toBe(404);
      } finally {
        await db.delete(hostMetrics);
        await db.$client.end();
      }
    });
  });

test("choosing which servers serve domains refuses anonymous callers", async ({ request }) => {
  const response = await request.put("/api/servers/any/domains", { data: { enabled: true } });
  expect(response.status()).toBe(401);
});

test("changing what a channel reports refuses anonymous callers", async ({ request }) => {
  const response = await request.patch("/api/notifications/any", {
    data: { events: ["memory.high"] },
  });
  expect(response.status()).toBe(401);
});

test("the metric history refuses anonymous readers", async ({ request }) => {
  expect((await request.get("/api/host/metrics")).status()).toBe(401);
  expect((await request.get("/api/applications/any/metrics")).status()).toBe(401);
});

test("the servers API refuses anonymous writes", async ({ request }) => {
  const response = await request.post("/api/servers", { data: { name: "Nope" } });
  expect(response.status()).toBe(401);
});

test("an unknown address explains itself and leads back", async ({ page }) => {
  const response = await page.goto("/no/such/page");
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle("Not found — Enerthya Host");
  await expect(page.getByRole("heading", { name: "There is no page here." })).toBeVisible();
  await expect(page.getByRole("main").getByText("Error 404", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the overview" })).toHaveAttribute("href", "/");
});

test("dashboard routes send anonymous visitors to sign-in", async ({ page }) => {
  await page.goto("/deployments");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test.describe("appearance", () => {
  test("dark is the default and the toggle survives a reload", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });
});

test.describe("services", () => {
  test("better-auth answers on its own route", async ({ request }) => {
    const response = await request.get("/api/auth/ok");
    expect(response.ok()).toBe(true);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  test("health reports what the panel knows", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.ok()).toBe(true);

    const body = (await response.json()) as {
      status?: string;
      auth?: string;
      runtime?: { recommended?: "podman" | "docker" | null };
    };
    expect(body.status).toBe("ok");
    expect(body.auth).toBe("better-auth");
    expect(["podman", "docker", null]).toContain(body.runtime?.recommended);
  });

  test("icons are served from public and linked in the head", async ({ page, request }) => {
    for (const asset of ["/icon.png", "/apple-icon.png"]) {
      const response = await request.get(asset);
      expect(response.ok(), asset).toBe(true);
      expect(response.headers()["content-type"], asset).toContain("image/png");
    }

    await page.goto("/sign-in");
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/icon.png");
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      "/apple-icon.png",
    );
  });

  test("robots.txt keeps the panel out of search engines", async ({ request }) => {
    const response = await request.get("/robots.txt");
    expect(response.ok()).toBe(true);
    expect(await response.text()).toContain("Disallow: /");
  });

  test("sitemap.xml lists only the sessionless routes", async ({ request }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.ok()).toBe(true);

    const body = await response.text();
    expect(body).toContain("<urlset");
    expect(body).toContain("/sign-in");
    expect(body).not.toContain("/servers");
  });
});
