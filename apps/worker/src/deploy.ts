import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { type ComposePlan, type ComposeService, planStack } from "@enerthya/core/compose";
import { decryptSecret } from "@enerthya/core/crypto";
import { isPermittedMountSource } from "@enerthya/core/mounts";
import { publishRoutes } from "@enerthya/core/proxy";
import { redactCredentials } from "@enerthya/core/redact";
import {
  buildImage,
  connectRuntime,
  containerName,
  createAndStart,
  ensureNetwork,
  ensureVolume,
  imageExists,
  listApplicationContainers,
  missingRuntimeMessage,
  pullImage,
  type RuntimeConnection,
  removeNetwork,
  stopAndRemove,
  waitForContainerHealthy,
  waitForHealthy,
} from "@enerthya/core/runtime";
import {
  appendDeploymentLog,
  applicationHasDomains,
  type Database,
  type DeploymentTarget,
  finishDeploymentAttempt,
  getDb,
  heartbeatDeploymentAttempt,
  insertDeploymentServices,
  recordDeploymentService,
  recordStep,
  selectDeploymentStatus,
  selectDeploymentTarget,
  selectDomainRoutes,
  selectEncryptedEnvVars,
  selectSteps,
  setDeploymentRuntime,
  setDeploymentSource,
  startDeploymentAttempt,
  transitionDeployment,
  withAdvisoryLock,
  withApplicationLock,
} from "@enerthya/db";
import { execa } from "execa";
import {
  composeVolumeMounts,
  mergeServiceEnvironment,
  readComposeStack,
  singleService,
} from "./compose";
import { isStepDone } from "./deploy-steps";
import { imageTagFor } from "./naming";
import { notifyFailure } from "./notify";

/**
 * Clones one branch into `dir` and returns the commit that was cloned. The
 * clone is shallow: a deployment needs the tip of a branch, not its history,
 * and the command never prompts for a password.
 */
export async function cloneRepository(
  url: string,
  branch: string,
  dir: string,
  privateKey?: string,
): Promise<string> {
  let keyDir: string | null = null;
  try {
    let sshCommand = "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new";
    if (privateKey) {
      keyDir = await mkdtemp(join(tmpdir(), "enerthya-key-"));
      const keyFile = join(keyDir, "deploy_key");
      await writeFile(keyFile, privateKey, { mode: 0o600 });
      // IdentitiesOnly: an agent on the host must not offer a different key.
      sshCommand = `ssh -i ${keyFile} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new`;
    }

    const clone = await execa("git", ["clone", "--depth", "1", "--branch", branch, url, dir], {
      timeout: 120_000,
      reject: false,
      env: { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: sshCommand },
    });
    if (clone.exitCode !== 0) {
      const detail = clone.stderr.trim() || `git exited with ${clone.exitCode}`;
      throw new Error(`Could not clone ${redactCredentials(url)} (${branch}): ${detail}`);
    }

    const head = await execa("git", ["rev-parse", "HEAD"], { cwd: dir, timeout: 30_000 });
    return head.stdout.trim();
  } finally {
    if (keyDir) await rm(keyDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Runs one deployment end to end: source → image → container → health check →
 * swap. The first transition claims the job, so a second worker, a retried job
 * or a worker restarted mid-deploy finds the row already out of `queued` and
 * leaves it alone.
 *
 * A failure removes the container this deployment created and leaves the
 * previous one running: a broken release never takes traffic away from a
 * working one.
 */
export async function runDeployment(
  deploymentId: string,
  options: { resume?: boolean } = {},
): Promise<void> {
  const db = getDb();
  const resume = options.resume === true;
  const log = (line: string) => appendDeploymentLog(db, deploymentId, line).catch(() => undefined);

  // The application is read before the claim so the run can take its lock: two
  // deployments of one application stop each other's containers, and a resume
  // must not adopt a deployment another worker is still running.
  const target = await selectDeploymentTarget(db, deploymentId);
  if (!target) {
    await transitionDeployment(
      db,
      deploymentId,
      ["queued", "building", "deploying", "healthcheck"],
      "failed",
      {
        error: "The application this deployment belongs to no longer exists.",
        finishedAt: new Date(),
      },
    );
    return;
  }

  const lock = await withApplicationLock(
    db,
    target.applicationId,
    () =>
      trackDeploymentAttempt(db, deploymentId, () =>
        executeDeployment(db, deploymentId, resume, target, log),
      ),
    {
      waitMs: 5 * 60_000,
      onAcquired: () => log("Application lock held."),
    },
  );
  if (!lock.locked) {
    // The row belongs to the run that holds the lock; touching it here would
    // fight that run. Leave it alone and say so.
    await log("Another deployment of this application is still running.");
  }
}

/**
 * Wraps the run in an attempt row and a heartbeat. The reconciler only fails a
 * deployment whose latest attempt stopped beating, so a live worker that is
 * still building is never declared dead.
 */
async function trackDeploymentAttempt(
  db: Database,
  deploymentId: string,
  run: () => Promise<void>,
): Promise<void> {
  const attempt = await startDeploymentAttempt(db, deploymentId);
  const timer = setInterval(() => {
    void heartbeatDeploymentAttempt(db, attempt.id).catch(() => undefined);
  }, 30_000);
  timer.unref();

  let failed = false;
  try {
    await run();
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    clearInterval(timer);
    const status = await selectDeploymentStatus(db, deploymentId).catch(() => null);
    await finishDeploymentAttempt(
      db,
      attempt.id,
      failed || status === "failed" ? "failed" : status === "running" ? "success" : "abandoned",
    ).catch(() => undefined);
  }
}

/**
 * The body of a deployment, already holding the application lock. The first
 * transition claims the job, so a second worker (or a retried job) finds the
 * row out of `queued` and leaves it alone.
 *
 * A failure removes the container this deployment created and leaves the
 * previous one running: a broken release never takes traffic away from a
 * working one.
 */
async function executeDeployment(
  db: Database,
  deploymentId: string,
  resume: boolean,
  target: DeploymentTarget,
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  // A fresh request may only claim `queued`. A resume is the reconciler saying
  // this deployment was interrupted, so it may claim the states this worker
  // itself owns — and nothing else: `running` is already serving, `failed` is
  // somebody's decision.
  const claimed = resume
    ? await transitionDeployment(
        db,
        deploymentId,
        ["building", "deploying", "healthcheck"],
        "building",
      )
    : await transitionDeployment(db, deploymentId, ["queued"], "building", {
        startedAt: new Date(),
      });
  if (!claimed) return;

  await log("Deployment claimed by the worker.");
  // Set when this run moved the row to `running`. A failure after that point
  // has to hand the route back, not only mark the deployment failed.
  let promoted = false;

  let runtime: RuntimeConnection | null = null;
  try {
    runtime = await connectRuntime();
  } catch (error) {
    await transitionDeployment(db, deploymentId, ["building"], "failed", {
      error: error instanceof Error ? error.message : missingRuntimeMessage(),
      finishedAt: new Date(),
    });
    return;
  }
  if (!runtime) {
    await log(missingRuntimeMessage());
    await transitionDeployment(db, deploymentId, ["building"], "failed", {
      error: missingRuntimeMessage(),
      finishedAt: new Date(),
    });
    return;
  }
  await log(`Runtime: ${runtime.kind} at ${runtime.address}.`);

  let contextDir: string | null = null;
  let containerId: string | null = null;
  // Filled when a compose stack is read: the names the plan chose and the one
  // service this milestone can start. Null for every other kind.
  let compose: ComposeDeployment | null = null;
  // The step this run is in, so a failure records which one broke.
  let currentStep: "image" | "container" | "health" | "swap" = "image";

  try {
    const variables = await loadEnvVars(target.applicationId);
    const steps = resume ? await selectSteps(db, deploymentId) : [];
    if (resume) {
      const finished = steps.filter((step) => step.status === "done").map((step) => step.name);
      await log(`Resuming: ${finished.length > 0 ? finished.join(", ") : "no step finished"}.`);
    }

    currentStep = "image";
    let image: string;
    if (target.kind === "compose") {
      // The file decides the image and the container, so it is read before the
      // image step: a rejected stack fails here, with nothing created.
      const checkout = await checkoutCompose(target, deploymentId, log, (dir) => {
        contextDir = dir;
      });
      // Set before the image is built, so a build failure still names the
      // service in its row.
      compose = checkout.deployment;
      image = await prepareComposeEntryImage(
        runtime,
        target,
        deploymentId,
        checkout.dir,
        compose,
        variables.build,
      );
      await setDeploymentRuntime(db, deploymentId, { imageTag: image });
      await recordStep(db, deploymentId, "image", "done");
      await log(`Image ready: ${image}.`);
    } else if (isStepDone(steps, "image") && target.presetImage) {
      // The bundle that survived the interruption is the one this deployment
      // builds; cloning and building again would produce a second image and a
      // second wait for nothing.
      image = target.presetImage;
      await log(`Image already built: ${image}.`);
    } else {
      await log(
        target.presetImage
          ? `Rollback: running the image ${target.presetImage}.`
          : `Source: ${target.sourceType === "git" ? `${redactCredentials(target.gitUrl ?? "")} (${target.gitBranch})` : target.dockerImage}.`,
      );
      image = await prepareImage(
        runtime,
        target,
        deploymentId,
        (dir) => {
          contextDir = dir;
        },
        variables.build,
      );
      await setDeploymentRuntime(db, deploymentId, { imageTag: image });
      await recordStep(db, deploymentId, "image", "done");
      await log(`Image ready: ${image}.`);
    }

    // Losing `building` means another process owns the row now; continuing
    // would race it for the container and the route.
    if (!(await transitionDeployment(db, deploymentId, ["building"], "deploying")))
      throw new Error("The deployment left building before its container could start.");

    currentStep = "container";
    let hostPort = 0;
    // The name is deterministic for a deployment, so whatever survived an
    // interruption is found by name — reused when it is still alive, removed
    // when it is a corpse, instead of colliding with it on create.
    const name = compose
      ? compose.container.name
      : containerName(target.applicationSlug, deploymentId);
    const containerPort = compose?.service.containerPorts[0] ?? target.port;
    const existing = await runtime.client
      .getContainer(name)
      .inspect()
      .catch(() => null);
    if (existing) {
      const published = existing.NetworkSettings?.Ports?.[`${containerPort}/tcp`]?.[0]?.HostPort;
      const service = target.kind === "service";
      const reusable = existing.State?.Running && (service || !!published);
      if (reusable) {
        containerId = existing.Id;
        hostPort = published ? Number(published) : 0;
        await setDeploymentRuntime(db, deploymentId, { containerId, hostPort });
        await log(`Container already running: ${containerId.slice(0, 12)}.`);
      } else {
        await stopAndRemove(runtime.client, existing.Id).catch(() => undefined);
      }
    }
    if (!containerId) {
      if (compose) {
        // The network is per deployment and the volumes per application: a new
        // stack starts beside the old one, and its data outlives both.
        const labels = { "enerthya.managed": "true", "enerthya.application": target.applicationId };
        await ensureNetwork(runtime.client, compose.plan.network, labels);
        for (const volume of compose.plan.volumes) {
          await ensureVolume(runtime.client, volume, labels);
        }
      }
      // Re-check every bind source at the point of use. The panel validated
      // the shape, but the worker knows the application id and can resolve
      // symlinks, so a stored row cannot reach the install .env or the host.
      for (const volume of target.volumes ?? []) {
        const resolved = await realpath(volume.source).catch(() => volume.source);
        if (
          !isPermittedMountSource(volume.source, target.applicationId) ||
          !isPermittedMountSource(resolved, target.applicationId)
        ) {
          throw new Error(
            `Refusing to mount ${volume.source}: it is outside this application's permitted host paths.`,
          );
        }
        volume.source = resolved;
      }
      const service = target.kind === "service";
      const started = await createAndStart(runtime.client, {
        name,
        image,
        containerPort,
        publishPort: !service,
        memoryMb: 512,
        nanoCpus: 1_000_000_000,
        pidsLimit: 512,
        volumes: compose
          ? composeVolumeMounts(target.applicationSlug, compose.service)
          : (target.volumes ?? undefined),
        command: compose?.service.command ? ["/bin/sh", "-c", compose.service.command] : undefined,
        network: compose?.plan.network,
        networkAliases: compose ? [compose.service.name] : undefined,
        healthcheck: compose?.service.healthcheck ?? undefined,
        labels: {
          "enerthya.managed": "true",
          "enerthya.application": target.applicationId,
          "enerthya.environment": target.environmentId,
          "enerthya.deployment": deploymentId,
          ...(compose ? { "enerthya.service": compose.service.name } : {}),
        },
        env: compose
          ? mergeServiceEnvironment(variables.runtime, compose.service.environment)
          : variables.runtime,
      });
      containerId = started.id;
      hostPort = started.hostPort;
      await setDeploymentRuntime(db, deploymentId, { containerId, hostPort });
      await recordStep(db, deploymentId, "container", "done");
      await log(
        compose
          ? `Service ${compose.service.name} started: ${containerId.slice(0, 12)}.`
          : service
            ? `Service container started: ${containerId.slice(0, 12)}.`
            : `Container started on host port ${hostPort}.`,
      );
    }
    if (compose && containerId) {
      await recordDeploymentService(db, deploymentId, compose.service.name, "starting", {
        containerId,
      });
    }

    if (!(await transitionDeployment(db, deploymentId, ["deploying"], "healthcheck")))
      throw new Error("The deployment left deploying before its health check.");

    currentStep = "health";
    const healthcheckUrl = `http://127.0.0.1:${hostPort}${target.healthcheckPath}`;
    if (isStepDone(steps, "health")) {
      await log("Health check already passed.");
      if (compose) {
        await recordDeploymentService(db, deploymentId, compose.service.name, "healthy", {
          healthcheckUrl,
        });
      }
    } else if (target.kind === "service") {
      // A background process has no HTTP surface: "healthy" means it is still
      // running a moment after start, not that it answers a path.
      if (!containerId) throw new Error("The service container is missing.");
      await log("Service started; waiting for it to stay up.");
      await waitForRunning(runtime.client, containerId, 20_000);
      await recordStep(db, deploymentId, "health", "done");
    } else {
      if (compose?.service.healthcheck) {
        // The file asked for a health check, so the container's own probe is
        // waited for before the HTTP poll: passing one is not passing both.
        if (!containerId) throw new Error("The compose container is missing.");
        await log(`Container health check: ${compose.service.healthcheck.test.join(" ")}.`);
        await waitForContainerHealthy(runtime.client, containerId, {
          timeoutMs: composeHealthTimeoutMs(compose.service),
        });
      }
      await log(`Health check: ${target.healthcheckPath} on port ${hostPort}.`);
      await waitForHealthy(healthcheckUrl);
      await recordStep(db, deploymentId, "health", "done");
      if (compose) {
        await recordDeploymentService(db, deploymentId, compose.service.name, "healthy", {
          healthcheckUrl,
        });
      }
    }

    await log(target.kind === "service" ? "Service is up." : "Health check passed.");

    // The row becomes `running` before the proxy is touched, because
    // selectDomainRoutes resolves the newest running deployment: this is the
    // moment the route table would answer with the new port. Publishing it is
    // what actually moves the traffic, and it happens while the previous
    // container is still up and answering.
    currentStep = "swap";
    promoted = await transitionDeployment(db, deploymentId, ["healthcheck"], "running", {
      finishedAt: new Date(),
    });
    if (!promoted)
      throw new Error("The deployment left the health check before it could be promoted.");

    if (
      (target.kind === "web" || target.kind === "compose") &&
      (await applicationHasDomains(db, target.applicationId))
    ) {
      await publishDomainRoutes({ strict: true });
      await log("Traffic moved to the new container.");
    }

    // Traffic has moved; the swap is done and is recorded before anything
    // destructive happens, so a failure below cannot mark the deployment as
    // failed after it is already serving.
    await recordStep(db, deploymentId, "swap", "done");

    // Older containers go now — after the route points at the new one. A
    // failure here leaves a stray container, not a broken deployment.
    try {
      for (const container of await listApplicationContainers(
        runtime.client,
        target.applicationId,
      )) {
        if (container.id !== containerId) {
          await log(`Stopping the previous container ${container.id.slice(0, 12)}.`);
          await stopAndRemove(runtime.client, container.id);
        }
      }
    } catch (error) {
      await log(
        `Could not stop every previous container: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } catch (error) {
    const failedContainerId = containerId;
    if (containerId) {
      await stopAndRemove(runtime.client, containerId).catch(() => undefined);
      containerId = null;
    }
    const message = error instanceof Error ? error.message : "The deployment failed.";
    if (compose) {
      // The stack never got started, so its service row is the one that says
      // why. The network goes with it; the named volumes are data and stay.
      await recordDeploymentService(db, deploymentId, compose.service.name, "failed", {
        containerId: failedContainerId,
        error: message,
      }).catch(() => undefined);
      await removeNetwork(runtime.client, compose.plan.network);
    }
    await recordStep(db, deploymentId, currentStep, "failed", { error: message }).catch(
      () => undefined,
    );
    await log(`Failed: ${message}`);
    void notifyFailure(target.applicationId, {
      applicationName: target.applicationName,
      applicationId: target.applicationId,
      deploymentId,
      error: message,
    });
    await transitionDeployment(
      db,
      deploymentId,
      ["building", "deploying", "healthcheck", "running"],
      "failed",
      { error: message, finishedAt: new Date() },
    );
    // A deployment that failed after it was promoted must stop being the
    // route's answer: the previous deployment is still `running`, so
    // republishing hands the domain back to the container that never stopped.
    if (promoted) await publishDomainRoutes();
  } finally {
    if (contextDir) await rm(contextDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * A service is ready when its process is still alive after it had time to
 * crash. The runtime restarts a container that exits, so the check looks at
 * the current state rather than trusting that start() returning meant success.
 */
async function waitForRunning(
  client: RuntimeConnection["client"],
  containerId: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "unknown";
  while (Date.now() < deadline) {
    const info = await client.getContainer(containerId).inspect();
    if (info.State?.Running && !info.State.Restarting) return;
    last = info.State?.Status ?? "unknown";
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `The service did not stay running within ${Math.round(timeoutMs / 1000)}s (last: ${last}).`,
  );
}

/** Loads every domain the panel knows about into the reverse proxy. */
async function publishDomainRoutes({ strict = false }: { strict?: boolean } = {}): Promise<void> {
  const adminUrl = process.env.CADDY_ADMIN_URL;
  // No admin URL means this worker does not run the proxy. The deployment still
  // succeeds there; the domain is simply not served from this machine.
  if (!adminUrl) return;
  try {
    // One writer for the whole route table: the read and the /load happen
    // inside the lock, so a publish cannot be built from a snapshot another
    // publish has already made stale.
    const result = await withAdvisoryLock(
      getDb(),
      "proxy:routes",
      async () => publishRoutes(adminUrl, await selectDomainRoutes(getDb())),
      { waitMs: 60_000 },
    );
    if (!result.locked) throw new Error("another route publish is still running");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Strict is the swap: a deployment that cannot move the traffic must not be
    // reported as running, and the previous container must not be stopped.
    if (strict) throw new Error(`The proxy did not accept the new route: ${message}`);
    console.error(`[enerthya-worker] could not publish proxy routes: ${message}`);
  }
}

/**
 * Decrypts the application's variables and splits them the way the schema
 * promises: every one reaches the container, and the ones marked build-time
 * also reach the build. The panel never sees this plaintext.
 */
async function loadEnvVars(applicationId: string): Promise<{
  runtime: string[];
  build: Record<string, string>;
}> {
  const rows = await selectEncryptedEnvVars(getDb(), applicationId);
  const runtime: string[] = [];
  const build: Record<string, string> = {};
  for (const row of rows) {
    const value = decryptSecret(row.valueEncrypted);
    runtime.push(`${row.key}=${value}`);
    if (row.isBuildTime) build[row.key] = value;
  }
  return { runtime, build };
}

async function prepareImage(
  runtime: RuntimeConnection,
  target: DeploymentTarget,
  deploymentId: string,
  onContext: (dir: string) => void,
  buildArgs: Record<string, string> = {},
): Promise<string> {
  // A rollback decided the image when the deployment was queued: rebuild
  // nothing, run exactly what served before.
  if (target.presetImage) {
    // A rollback to an image this host already built must not need a registry.
    if (!(await imageExists(runtime.client, target.presetImage))) {
      await pullImage(runtime.client, target.presetImage);
    }
    return target.presetImage;
  }

  if (target.sourceType === "image") {
    if (!target.dockerImage) throw new Error("The application has no image reference.");
    if (!(await imageExists(runtime.client, target.dockerImage))) {
      await pullImage(runtime.client, target.dockerImage);
    }
    return target.dockerImage;
  }

  if (!target.gitUrl) throw new Error("The application has no repository URL.");
  if (target.buildType !== "dockerfile") {
    throw new Error(
      `${target.buildType} builds are not implemented yet. Choose Dockerfile, or deploy an image directly.`,
    );
  }

  const dir = await mkdtemp(join(tmpdir(), "enerthya-"));
  onContext(dir);
  const privateKey = target.deployKeyEncrypted
    ? decryptSecret(target.deployKeyEncrypted)
    : undefined;
  const commitSha = await cloneRepository(target.gitUrl, target.gitBranch, dir, privateKey);
  await setDeploymentSource(getDb(), deploymentId, { commitSha });

  const image = imageTagFor(target.applicationSlug, deploymentId);
  await buildImage(runtime.client, dir, image, "Dockerfile", buildArgs);
  return image;
}

/** What the worker learned from the compose file for this deployment. */
type ComposeDeployment = {
  plan: ComposePlan;
  service: ComposeService;
  container: { service: string; name: string; entry: boolean };
  file: string;
};

/**
 * Clones the repository, reads its Compose file and writes the plan. Nothing
 * has been created at this point: a file with issues or a multi-service stack
 * fails here, before a network or a container exists.
 */
async function checkoutCompose(
  target: DeploymentTarget,
  deploymentId: string,
  log: (line: string) => Promise<unknown>,
  onContext: (dir: string) => void,
): Promise<{ dir: string; deployment: ComposeDeployment }> {
  if (!target.gitUrl) throw new Error("A compose application needs a repository URL.");
  const dir = await mkdtemp(join(tmpdir(), "enerthya-compose-"));
  onContext(dir);
  const privateKey = target.deployKeyEncrypted
    ? decryptSecret(target.deployKeyEncrypted)
    : undefined;
  const commitSha = await cloneRepository(target.gitUrl, target.gitBranch, dir, privateKey);
  await setDeploymentSource(getDb(), deploymentId, { commitSha });

  const { stack, file } = await readComposeStack(dir);
  const service = singleService(stack);
  const plan = planStack(stack, { slug: target.applicationSlug, deploymentId });
  const container = plan.containers.find((entry) => entry.entry) ?? plan.containers[0];
  if (!container) throw new Error("The compose plan produced no container.");

  await insertDeploymentServices(getDb(), deploymentId, [{ service: service.name }]);
  await recordDeploymentService(getDb(), deploymentId, service.name, "building");
  await log(`Compose file: ${file} (service ${service.name}).`);
  return { dir, deployment: { plan, service, container, file } };
}

/**
 * The image the entry service runs: built from its `build` context, or pulled
 * when it only names an `image`. A rollback or a resumed image step already
 * chose the image tag, so neither is redone.
 */
async function prepareComposeEntryImage(
  runtime: RuntimeConnection,
  target: DeploymentTarget,
  deploymentId: string,
  checkoutDir: string,
  deployment: ComposeDeployment,
  buildArgs: Record<string, string> = {},
): Promise<string> {
  if (target.presetImage) {
    if (!(await imageExists(runtime.client, target.presetImage))) {
      await pullImage(runtime.client, target.presetImage);
    }
    return target.presetImage;
  }

  const service = deployment.service;
  if (service.build) {
    const root = resolve(checkoutDir);
    const contextDir = resolve(root, service.build.context);
    if (contextDir !== root && !contextDir.startsWith(`${root}${sep}`)) {
      throw new Error(`The build context for ${service.name} is outside the repository.`);
    }
    const image = imageTagFor(target.applicationSlug, deploymentId);
    await buildImage(
      runtime.client,
      contextDir,
      image,
      service.build.dockerfile ?? "Dockerfile",
      buildArgs,
    );
    return image;
  }

  if (!service.image) {
    throw new Error(`The compose service ${service.name} has neither an image nor a build.`);
  }
  // There is no "pull unless present" helper beyond this pair, so the compose
  // path uses the same imageExists + pullImage an image-backed app takes.
  if (!(await imageExists(runtime.client, service.image))) {
    await pullImage(runtime.client, service.image);
  }
  return service.image;
}

/** How long the file's own health check may take: start period plus retries. */
function composeHealthTimeoutMs(service: ComposeService): number {
  const health = service.healthcheck;
  if (!health) return 120_000;
  const seconds = health.startPeriodSeconds + health.intervalSeconds * health.retries + 15;
  return Math.min(10 * 60_000, Math.max(30_000, seconds * 1000));
}
