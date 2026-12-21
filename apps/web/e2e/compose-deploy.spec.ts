import { execFileSync } from "node:child_process";
import { createDb, selectDeploymentServices } from "@enerthya/db";
import { expect, test } from "@playwright/test";
import { signInToInstall } from "./support/install-auth";

/**
 * The documented nginx + redis stack, deployed through the installed panel and
 * its real worker: clone from a real git remote, both images, the health-gated
 * `depends_on`, the entry's HTTP check and the published port.
 *
 * The git remote is a bare repository built from e2e/fixtures/compose-stack and
 * served over smart HTTP by e2e/support/git-fixture-server.mjs; the worker
 * refuses file:// URLs, so the fixture has to arrive through the same clone
 * path a real repository does.
 */
const DATABASE_URL = process.env.INSTALLER_DATABASE_URL ?? process.env.E2E_DATABASE_URL;
const FIXTURE_URL = process.env.COMPOSE_FIXTURE_URL ?? "http://127.0.0.1:8931/compose-stack.git";

const DEPLOY_TIMEOUT_MS = 6 * 60_000;

function database() {
  if (!DATABASE_URL) {
    throw new Error(
      "Set INSTALLER_DATABASE_URL to the installed panel's Postgres URL so the spec can read deployment_service.",
    );
  }
  return createDb(DATABASE_URL);
}

test("the compose example reaches healthy services and answers on its entry port", async ({
  page,
  request,
}) => {
  test.setTimeout(DEPLOY_TIMEOUT_MS + 360_000);
  await signInToInstall(page);

  const db = database();
  try {
    const project = await page.request.post("/api/projects", {
      data: { name: `Compose ${Date.now().toString(36)}` },
    });
    expect(project.status()).toBe(201);
    const { id: projectId } = (await project.json()) as { id: string };

    const environment = await db.query.environments.findFirst({
      where: (table, { and, eq }) =>
        and(eq(table.projectId, projectId), eq(table.slug, "production")),
    });
    expect(environment, "the new project has a production environment").toBeTruthy();

    const application = await page.request.post("/api/applications", {
      data: {
        name: "Compose Example",
        environmentId: environment?.id,
        sourceType: "git",
        kind: "compose",
        gitUrl: FIXTURE_URL,
        gitBranch: "main",
        port: 80,
        healthcheckPath: "/",
      },
    });
    expect(application.status()).toBe(201);
    const { id: applicationId } = (await application.json()) as { id: string };

    const queued = await page.request.post(`/api/applications/${applicationId}/deploy`);
    expect(queued.status()).toBe(202);
    const { id: deploymentId } = (await queued.json()) as { id: string };

    // The worker owns the states; poll the row it writes instead of the panel,
    // and report the worker's own error and log when it fails.
    let deployment = await db.query.deployments.findFirst({
      where: (table, { eq }) => eq(table.id, deploymentId),
    });
    const deadline = Date.now() + DEPLOY_TIMEOUT_MS;
    while (deployment?.status !== "running" && deployment?.status !== "failed") {
      if (Date.now() > deadline) {
        throw new Error(
          `Deployment ${deploymentId} was still ${deployment?.status ?? "missing"} after ${DEPLOY_TIMEOUT_MS / 60_000} minutes.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      deployment = await db.query.deployments.findFirst({
        where: (table, { eq }) => eq(table.id, deploymentId),
      });
    }

    if (deployment?.status === "failed") {
      const services = await selectDeploymentServices(db, deploymentId);
      throw new Error(
        `Deployment failed: ${deployment.error ?? "no error recorded"}\n` +
          `Services: ${JSON.stringify(services, null, 2)}\nLog:\n${deployment.log ?? ""}`,
      );
    }

    expect(deployment?.status).toBe("running");
    expect(deployment?.hostPort, "the entry published a host port").toBeTruthy();

    const services = await selectDeploymentServices(db, deploymentId);
    expect(services.map((service) => service.service)).toEqual(["cache", "web"]);
    expect(services.map((service) => service.status)).toEqual(["healthy", "healthy"]);

    // Health-gated depends_on, proven by the rows: the cache was healthy before
    // the entry began starting, and the log names the wait it performed.
    const cache = services.find((service) => service.service === "cache");
    const web = services.find((service) => service.service === "web");
    expect(cache?.finishedAt, "cache finished its health check").toBeTruthy();
    expect(web?.startedAt, "web recorded its start").toBeTruthy();
    expect(cache?.finishedAt?.getTime()).toBeLessThanOrEqual(web?.startedAt?.getTime() ?? 0);
    expect(deployment?.log).toContain("Waiting for cache to be healthy.");
    expect(deployment?.log).toContain("Service cache is healthy.");
    // The volume belongs to this application, not to every stack with its name.
    expect(deployment?.log).toContain(
      `Volume redis-data: enerthya-app-${applicationId}-redis-data.`,
    );

    const entry = await request.get(`http://127.0.0.1:${deployment?.hostPort}/`);
    expect(entry.status()).toBe(200);
    expect(await entry.text()).toContain("Welcome to nginx!");

    // Caddy issues *.localhost certificates from its own authority, so the route,
    // TLS and the redirect are exercised without a public DNS record.
    const domain = "stack.localhost";
    const visit = (scheme: "http" | "https"): string => {
      try {
        return execFileSync(
          "curl",
          [
            ...["-sk", "-m", "5", "-o", "/dev/null", "-w", "%{http_code} %{redirect_url}"],
            ...["--resolve", `${domain}:80:127.0.0.1`, "--resolve", `${domain}:443:127.0.0.1`],
            `${scheme}://${domain}/`,
          ],
          { encoding: "utf8" },
        ).trim();
      } catch {
        return "no answer";
      }
    };
    const added = await page.request.post(`/api/applications/${applicationId}/domains`, {
      data: { hostname: domain },
    });
    expect(added.status()).toBe(201);
    await expect.poll(() => visit("https"), { timeout: 60_000 }).toBe("200");
    expect(visit("http")).toBe(`308 https://${domain}/`);
    // Its certificate is not one a browser trusts, so the check must not call it
    // active, and has to say why.
    const checked = () =>
      db.query.domains.findFirst({ where: (table, { eq }) => eq(table.hostname, domain) });
    await expect
      .poll(async () => (await checked())?.statusDetail, { timeout: 60_000 })
      .toBeTruthy();
    expect((await checked())?.status).not.toBe("active");

    // The runtime gives a container another host port each time it starts. The
    // worker has to notice, or the route keeps pointing at the old one.
    const containerId = deployment?.containerId;
    if (!containerId) throw new Error("The deployment recorded no container.");
    execFileSync("docker", ["restart", containerId]);
    const published = execFileSync("docker", ["port", containerId, "80/tcp"], { encoding: "utf8" });
    const portNow = Number(published.trim().split("\n")[0]?.split(":").at(-1));
    expect(portNow).toBeGreaterThan(0);
    await expect
      .poll(
        async () =>
          (
            await db.query.deployments.findFirst({
              where: (table, { eq }) => eq(table.id, deploymentId),
            })
          )?.hostPort,
        {
          timeout: 60_000,
          message: "the worker stores the port the restarted container publishes",
        },
      )
      .toBe(portNow);
    await expect.poll(() => visit("https"), { timeout: 30_000 }).toBe("200");

    // Caddy keeps its routes in memory, so one that restarts alone has none
    // until the worker notices.
    const proxy = execFileSync(
      "docker",
      ["ps", "-q", "--filter", "label=com.docker.compose.service=proxy"],
      { encoding: "utf8" },
    ).trim();
    execFileSync("docker", ["restart", proxy]);
    await expect.poll(() => visit("https"), { timeout: 60_000 }).toBe("200");

    // The stack keeps data, so a second deployment must find what the first one
    // stored, written by one version at a time.
    if (!cache?.containerId) throw new Error("The cache service recorded no container.");
    execFileSync("docker", ["exec", cache.containerId, "redis-cli", "set", "proof", "kept"]);
    const again = await page.request.post(`/api/applications/${applicationId}/deploy`);
    expect(again.status()).toBe(202);
    const { id: secondId } = (await again.json()) as { id: string };
    const second = () =>
      db.query.deployments.findFirst({ where: (table, { eq }) => eq(table.id, secondId) });
    await expect
      .poll(async () => (await second())?.status, { timeout: 180_000, intervals: [2_000] })
      .toMatch(/^(running|failed)$/);
    const redeployed = await second();
    expect(redeployed?.status, redeployed?.log ?? "").toBe("running");
    expect(redeployed?.log).toContain("the previous version stops before the new one starts");
    const newCache = (await selectDeploymentServices(db, secondId)).find(
      (service) => service.service === "cache",
    );
    expect(newCache?.containerId).not.toBe(cache.containerId);
    expect(
      execFileSync("docker", ["exec", newCache?.containerId ?? "", "redis-cli", "get", "proof"], {
        encoding: "utf8",
      }).trim(),
    ).toBe("kept");
    await expect.poll(() => visit("https"), { timeout: 30_000 }).toBe("200");

    // A finished backup can be drilled without stopping the stack. The compose
    // stack has a data volume, so the archive is real; the drill restores it
    // into throwaway volumes and checks the application is still answering.
    const created = await page.request.post(`/api/applications/${applicationId}/backups`);
    expect(created.status()).toBe(202);
    const { id: backupId } = (await created.json()) as { id: string };
    const backupRow = () =>
      db.query.applicationBackups.findFirst({
        where: (table, { eq }) => eq(table.id, backupId),
      });

    await expect
      .poll(async () => (await backupRow())?.status, {
        timeout: 180_000,
        intervals: [2_000],
      })
      .toBe("succeeded");
    const finished = await backupRow();
    expect(finished?.storagePath).toBeTruthy();
    expect(finished?.folders?.length ?? 0).toBeGreaterThan(0);

    const drilled = await page.request.post(`/api/application-backups/${backupId}/drill`);
    expect(drilled.status()).toBe(202);
    expect((await drilled.json()).drillState).toBe("queued");
    await expect
      .poll(async () => (await backupRow())?.drillState, {
        timeout: 180_000,
        intervals: [2_000],
      })
      .toBe("succeeded");
    expect((await backupRow())?.drillNote).toBeTruthy();

    // The drill used throwaway volumes; the stack is still answering.
    expect(visit("https")).toBe("200");

    await page.goto(`/applications/${applicationId}/backups`);
    await expect(page.getByText(/Drill succeeded/)).toBeVisible({ timeout: 30_000 });
  } finally {
    await db.$client.end();
  }
});
