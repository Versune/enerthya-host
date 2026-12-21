import { execFileSync } from "node:child_process";
import { createDb } from "@enerthya/db";
import { expect, test } from "@playwright/test";
import { signInToInstall } from "./support/install-auth";

/**
 * A repository without a Dockerfile, deployed through the installed panel and
 * its real worker: the release image has to hold both tools, read the project
 * in its own container, and build it on this host.
 */
const DATABASE_URL = process.env.INSTALLER_DATABASE_URL ?? "";
const REPOSITORY = "http://127.0.0.1:8931/node-app.git";

for (const buildType of ["railpack", "nixpacks"] as const) {
  test(`${buildType} deploys a repository without a Dockerfile`, async ({ page, request }) => {
    test.setTimeout(8 * 60_000);
    await signInToInstall(page);
    const db = createDb(DATABASE_URL);

    const project = await page.request.post("/api/projects", {
      data: { name: `${buildType} ${Date.now().toString(36)}` },
    });
    expect(project.status()).toBe(201);
    const { id: projectId } = (await project.json()) as { id: string };
    const environment = await db.query.environments.findFirst({
      where: (table, { and, eq }) =>
        and(eq(table.projectId, projectId), eq(table.slug, "production")),
    });

    const application = await page.request.post("/api/applications", {
      data: {
        name: `Node ${buildType}`,
        environmentId: environment?.id,
        sourceType: "git",
        kind: "web",
        gitUrl: REPOSITORY,
        buildType,
        port: 8080,
      },
    });
    expect(application.status()).toBe(201);
    const { id } = (await application.json()) as { id: string };
    const variable = await page.request.post(`/api/applications/${id}/env-vars`, {
      data: { key: "BUILD_NOTE", value: "a-secret-note", isBuildTime: true },
    });
    expect(variable.status()).toBe(201);

    const queued = await page.request.post(`/api/applications/${id}/deploy`);
    expect(queued.status()).toBe(202);
    const { id: deploymentId } = (await queued.json()) as { id: string };
    const deployment = () =>
      db.query.deployments.findFirst({ where: (table, { eq }) => eq(table.id, deploymentId) });
    await expect
      .poll(async () => (await deployment())?.status, { timeout: 420_000, intervals: [2_000] })
      .toMatch(/^(running|failed)$/);

    const finished = await deployment();
    expect(finished?.status, `${finished?.error}\n${finished?.log}`).toBe("running");
    // Its own port, read from PORT, and the variable the build was given.
    const answer = await request.get(`http://127.0.0.1:${finished?.hostPort}/`);
    expect(await answer.text()).toBe("built with a-secret-note");
    expect(finished?.log).toContain("start: npm run start");
    expect(finished?.log).not.toContain("a-secret-note");

    const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" });
    const readers = docker("ps", "-aq", "--filter", "label=enerthya.verification");
    expect(readers.trim(), "the container that read the project is gone").toBe("");
    const image = finished?.imageTag ?? "";
    expect(docker("run", "--rm", "--entrypoint", "ls", image, "-a", "/app")).not.toContain(
      ".git\n",
    );
  });
}

test("a data app can be backed up and drilled without touching it", async ({ page, request }) => {
  test.setTimeout(8 * 60_000);
  await signInToInstall(page);
  const db = createDb(DATABASE_URL);

  const project = await page.request.post("/api/projects", {
    data: { name: `Drill ${Date.now().toString(36)}` },
  });
  expect(project.status()).toBe(201);
  const { id: projectId } = (await project.json()) as { id: string };
  const environment = await db.query.environments.findFirst({
    where: (table, { and, eq }) =>
      and(eq(table.projectId, projectId), eq(table.slug, "production")),
  });

  const application = await page.request.post("/api/applications", {
    data: {
      name: "Drill App",
      environmentId: environment?.id,
      sourceType: "git",
      kind: "web",
      gitUrl: REPOSITORY,
      buildType: "railpack",
      port: 8080,
      dataPaths: ["/data"],
    },
  });
  expect(application.status()).toBe(201);
  const { id: applicationId } = (await application.json()) as { id: string };

  const queued = await page.request.post(`/api/applications/${applicationId}/deploy`);
  expect(queued.status()).toBe(202);
  const { id: deploymentId } = (await queued.json()) as { id: string };
  const deployment = () =>
    db.query.deployments.findFirst({ where: (table, { eq }) => eq(table.id, deploymentId) });
  await expect
    .poll(async () => (await deployment())?.status, { timeout: 420_000, intervals: [2_000] })
    .toMatch(/^(running|failed)$/);
  const finished = await deployment();
  expect(finished?.status, `${finished?.error}\n${finished?.log}`).toBe("running");

  const proof = () => request.get(`http://127.0.0.1:${finished?.hostPort}/proof`);
  expect((await proof()).status()).toBe(200);
  expect(await (await proof()).text()).toBe("drill proof");

  // Create a real backup, wait for it, and drill it without stopping the app.
  const created = await page.request.post(`/api/applications/${applicationId}/backups`);
  expect(created.status()).toBe(202);
  const { id: backupId } = (await created.json()) as { id: string };
  const backupRow = () =>
    db.query.applicationBackups.findFirst({
      where: (table, { eq }) => eq(table.id, backupId),
    });

  await expect
    .poll(async () => (await backupRow())?.status, { timeout: 180_000, intervals: [2_000] })
    .toBe("succeeded");
  const finishedBackup = await backupRow();
  expect(finishedBackup?.storagePath).toBeTruthy();
  expect(finishedBackup?.folders?.length ?? 0).toBeGreaterThan(0);

  const drilled = await page.request.post(`/api/application-backups/${backupId}/drill`);
  expect(drilled.status()).toBe(202);
  expect((await drilled.json()).drillState).toBe("queued");
  await expect
    .poll(async () => (await backupRow())?.drillState, { timeout: 180_000, intervals: [2_000] })
    .toBe("succeeded");
  expect((await backupRow())?.drillNote).toBeTruthy();

  // The drill used throwaway volumes; the app still serves its data.
  const after = await proof();
  expect(after.status()).toBe(200);
  expect(await after.text()).toBe("drill proof");

  await page.goto(`/applications/${applicationId}/backups`);
  await expect(page.getByText(/Drill succeeded/)).toBeVisible({ timeout: 30_000 });
  await db.$client.end();
});
