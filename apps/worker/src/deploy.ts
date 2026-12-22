import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { type ComposePlan, type ComposeService, planStack } from "@enerthya/core/compose";
import { decryptSecret } from "@enerthya/core/crypto";
import { dataVolumeName } from "@enerthya/core/data-paths";
import { DISK_FREE_COMMAND, diskRefusal, parseDiskFree } from "@enerthya/core/disk";
import { APPLICATION_LABEL, IMAGES_KEPT } from "@enerthya/core/image-retention";
import { isPermittedMountSource } from "@enerthya/core/mounts";
import { publishRoutes } from "@enerthya/core/proxy";
import { redactCredentials } from "@enerthya/core/redact";
import { type RegistryAuth, registryServerAddress } from "@enerthya/core/registry";
import { describeLimits, limitsRefusal, nanoCpus } from "@enerthya/core/resources";
import {
  buildImage,
  ContainerStoppedError,
  containerName,
  countRestarts,
  createAndStart,
  ensureNetwork,
  ensureVolume,
  imageExists,
  listApplicationContainers,
  missingRuntimeMessage,
  pullImage,
  type RuntimeConnection,
  readContainerOutput,
  readServerCapacity,
  removeNetwork,
  stopAndRemove,
  storesImagesInContainerd,
  waitForContainerHealthy,
  waitForHealthy,
  whyContainerStopped,
} from "@enerthya/core/runtime";
import { bindMountRefusal, rollbackRefusal } from "@enerthya/core/target";
import {
  closeServerRuntime,
  connectServerRuntime,
  openDaemonSocket,
  openHealthcheckTunnel,
  runServerCommand,
  type ServerTarget,
} from "@enerthya/core/transport";
import {
  appendDeploymentLog,
  applicationHasDomains,
  type Database,
  type DeploymentTarget,
  type DeployServer,
  finishDeploymentAttempt,
  getDb,
  heartbeatDeploymentAttempt,
  insertDeploymentServices,
  recordDeploymentService,
  recordStep,
  selectDeploymentStatus,
  selectDeploymentTarget,
  selectDeployServer,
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
  resolveComposeVolumes,
} from "./compose";
import { isStepDone } from "./deploy-steps";
import { applicationNetworks } from "./environment-network";
import { letRequestsFinish, pausePreviousVersion, resumePreviousVersion } from "./handover";
import { removeImages } from "./image-cleanup";
import { enqueueDeploymentScan } from "./image-scan";
import { imageTagFor } from "./naming";
import { prepareNixpacksBuild } from "./nixpacks";
import { notifyFailure } from "./notify";
import { syncPublishedPorts } from "./port-sync";
import { withPort } from "./project-reader";
import { localProxyRoutes } from "./proxy-routes";
import { buildRailpackImage, readRailpackPlan } from "./railpack";
import { publishServerRoutes, requestRemoteProxyUpdate } from "./remote-proxies";
import { serverTransport } from "./server-runtime";

/**
 * Checks one branch out into `dir` and returns the commit that was cloned. The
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
    // Not part of any build: copied into an image, a web server would hand the
    // source and its history to anyone who asks for /.git.
    await rm(join(dir, ".git"), { recursive: true, force: true });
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
 * working one. An application that keeps data is the exception: its previous
 * version stops first and is started again when the new one fails.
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
 * working one. An application that keeps data is the exception: its previous
 * version stops first and is started again when the new one fails.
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
  let deployed = false;
  let trafficMoved = false;

  // The host this deployment runs on. The row was copied from the application
  // when the deployment was queued; a row created before that column existed
  // falls back to where the application points today.
  let server: DeployServer | null = null;
  try {
    server = await resolveDeploymentServer(db, target);
  } catch (error) {
    await failBeforeWork(db, deploymentId, log, error);
    return;
  }
  const remote = server && !server.isLocal ? serverTransport(server) : null;
  if (server) {
    await log(
      `Target: ${server.name} (${server.isLocal ? "this machine" : `${server.username}@${server.host}:${server.port}`}).`,
    );
  }

  // A rollback runs an image that exists on the host that built it. Deciding
  // that before any connection or pull means a mismatch fails here, with the
  // previous container untouched.
  const rollbackProblem = rollbackRefusal({
    image: target.presetImage,
    rollbackHost: await imageHost(db, target.rollbackServerId),
    targetHost: server && !server.isLocal ? server.id : "local",
  });
  if (rollbackProblem) {
    await failBeforeWork(db, deploymentId, log, rollbackProblem);
    return;
  }

  // Host paths mean this machine. Checked before the build so a remote
  // application with mounts fails without pulling or compiling anything.
  const mountProblem = bindMountRefusal(target.volumes, remote !== null);
  if (mountProblem) {
    await failBeforeWork(db, deploymentId, log, mountProblem);
    return;
  }

  let runtime: RuntimeConnection | null = null;
  try {
    runtime = await connectServerRuntime(remote);
  } catch (error) {
    await failBeforeWork(db, deploymentId, log, error);
    return;
  }
  if (!runtime) {
    await failBeforeWork(db, deploymentId, log, missingRuntimeMessage());
    return;
  }
  await log(`Runtime: ${runtime.kind} at ${runtime.address}.`);

  // Asked before anything is built, and before a version that keeps data stops.
  const capacity = await readServerCapacity(runtime.client).catch(() => null);
  const limitsProblem = capacity ? limitsRefusal(target, capacity) : null;
  if (limitsProblem) {
    await failBeforeWork(db, deploymentId, log, limitsProblem);
    return;
  }
  await log(`Limits: ${describeLimits(target)}${target.kind === "compose" ? " per service" : ""}.`);

  // A full disk on another machine otherwise fails mid-pull, after the work began.
  if (remote && server) {
    const free = await runServerCommand(remote, DISK_FREE_COMMAND)
      .then(parseDiskFree)
      .catch(async (error: unknown) => {
        await log(
          `Could not read the free disk space of ${server.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      });
    const diskProblem = diskRefusal(free, server.name);
    if (diskProblem) {
      await failBeforeWork(db, deploymentId, log, diskProblem);
      return;
    }
  }

  let contextDir: string | null = null;
  let containerId: string | null = null;
  // Filled when a compose stack is read: the names the plan chose and the one
  // service this milestone can start. Null for every other kind.
  let compose: ComposeDeployment | null = null;
  // The step this run is in, so a failure records which one broke.
  let currentStep: "image" | "container" | "health" | "swap" = "image";

  try {
    const variables = await loadEnvVars(target.applicationId);
    const readsProject = ["nixpacks", "railpack"].includes(target.buildType);
    if (target.kind === "web" && target.sourceType === "git" && readsProject) {
      variables.runtime = withPort(variables.runtime, target.port);
    }
    const steps = resume ? await selectSteps(db, deploymentId) : [];
    if (resume) {
      const finished = steps.filter((step) => step.status === "done").map((step) => step.name);
      await log(`Resuming: ${finished.length > 0 ? finished.join(", ") : "no step finished"}.`);
    }

    currentStep = "image";
    let image: string;
    if (target.kind === "compose") {
      // The file decides the images and the containers, so it is read before
      // the image step: a rejected stack fails here, with nothing created.
      const checkout = await checkoutCompose(target, deploymentId, log, (dir) => {
        contextDir = dir;
      });
      // Set before the images are built, so a build failure still names the
      // service in its row.
      compose = checkout.deployment;
      await prepareComposeImages(
        db,
        runtime,
        target,
        deploymentId,
        checkout.dir,
        compose,
        variables.build,
        log,
      );
      const entryImage = compose.images.get(compose.entry.name);
      if (!entryImage) throw new Error(`The compose service ${compose.entry.name} has no image.`);
      image = entryImage;
      await setDeploymentRuntime(db, deploymentId, { imageTag: image });
      await recordStep(db, deploymentId, "image", "done");
      await log(
        `Images ready: ${[...compose.images]
          .map(([service, tag]) => `${service} (${tag})`)
          .join(", ")}.`,
      );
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
        log,
        () => openDaemonSocket(remote, runtime),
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
    // Managed databases run on this machine; a remote host has no way to them.
    const networks = remote ? [] : await applicationNetworks(runtime.client, target.environmentId);
    if (compose) {
      // Resolved before anything stops, because this can refuse the deployment.
      compose.volumes = await resolveComposeVolumes(
        runtime.client,
        { id: target.applicationId, slug: target.applicationSlug },
        compose.plan.volumes,
      );
    }
    const dataPaths = compose ? [] : (target.dataPaths ?? []);
    if (compose ? compose.volumes.size > 0 : dataPaths.length + (target.volumes?.length ?? 0) > 0) {
      await pausePreviousVersion(runtime.client, target.applicationId, deploymentId, log);
    }
    if (compose) {
      // Every service starts on the deployment's own network, in the order the
      // file asked for; the entry is the only one that publishes a port.
      const started = await startComposeStack(
        db,
        runtime,
        target,
        deploymentId,
        compose,
        variables.runtime,
        networks,
        log,
      );
      containerId = started.containerId;
      hostPort = started.hostPort;
      await setDeploymentRuntime(db, deploymentId, { containerId, hostPort });
      await recordStep(db, deploymentId, "container", "done");
      await log(
        `Stack started: ${compose.services.length} service${compose.services.length === 1 ? "" : "s"} on ${compose.plan.network}.`,
      );
    } else {
      // The name is deterministic for a deployment, so whatever survived an
      // interruption is found by name — reused when it is still alive, removed
      // when it is a corpse, instead of colliding with it on create.
      const name = containerName(target.applicationSlug, deploymentId);
      const containerPort = target.port;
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
        const labels = {
          "enerthya.managed": "true",
          "enerthya.application": target.applicationId,
        };
        const dataVolumes = dataPaths.map((path) => ({
          source: dataVolumeName(target.applicationId, path),
          target: path,
        }));
        for (const volume of dataVolumes) {
          await ensureVolume(runtime.client, volume.source, labels);
          await log(`Data folder ${volume.target}: volume ${volume.source}.`);
        }
        const service = target.kind === "service";
        const started = await createAndStart(runtime.client, {
          name,
          image,
          containerPort,
          publishPort: !service,
          memoryMb: target.memoryMb,
          nanoCpus: nanoCpus(target),
          pidsLimit: 512,
          volumes: [...(target.volumes ?? []), ...dataVolumes],
          labels: {
            ...labels,
            "enerthya.environment": target.environmentId,
            "enerthya.deployment": deploymentId,
          },
          env: variables.runtime,
          joinNetworks: networks,
        });
        containerId = started.id;
        hostPort = started.hostPort;
        await setDeploymentRuntime(db, deploymentId, { containerId, hostPort });
        await recordStep(db, deploymentId, "container", "done");
        await log(
          service
            ? `Service container started: ${containerId.slice(0, 12)}.`
            : `Container started on host port ${hostPort}.`,
        );
      }
    }

    if (!(await transitionDeployment(db, deploymentId, ["deploying"], "healthcheck")))
      throw new Error("The deployment left deploying before its health check.");

    currentStep = "health";
    // The host's own URL: `deployment_service.healthcheck_url` records where
    // the container listens on the host, and the panel never links to it.
    const healthcheckUrl = `http://127.0.0.1:${hostPort}${target.healthcheckPath}`;
    if (isStepDone(steps, "health")) {
      await log("Health check already passed.");
      if (compose) {
        await recordDeploymentService(db, deploymentId, compose.entry.name, "healthy", {
          healthcheckUrl,
        });
      }
    } else if (target.kind === "service") {
      // A background process has no HTTP surface: "healthy" means it is still
      // running a moment after start, not that it answers a path.
      if (!containerId) throw new Error("The service container is missing.");
      await log("Service started; waiting for it to stay up.");
      await waitForRunning(runtime.client, containerId, 20_000, SERVICE_SETTLE_MS);
      await recordStep(db, deploymentId, "health", "done");
    } else {
      if (compose?.entry.healthcheck) {
        // The file asked for a health check, so the container's own probe is
        // waited for before the HTTP poll: passing one is not passing both.
        if (!containerId) throw new Error("The compose container is missing.");
        await log(`Container health check: ${compose.entry.healthcheck.test.join(" ")}.`);
        await waitForContainerHealthy(runtime.client, containerId, {
          timeoutMs: composeHealthTimeoutMs(compose.entry),
        });
      }
      await log(
        `Health check: ${target.healthcheckPath} on port ${hostPort}${
          remote ? ` of ${server?.name}, through the SSH tunnel` : ""
        }.`,
      );
      // A remote container publishes its port on that host's loopback, which
      // this machine cannot reach; the poll runs through a tunnel on the same
      // SSH connection the deploy already holds.
      const tunnel = await openHealthcheckTunnel(remote, hostPort, { timeoutMs: 30_000 });
      try {
        const id = containerId;
        await waitForHealthy(`${tunnel.url}${target.healthcheckPath}`, {
          restarts: id ? () => countRestarts(runtime.client, id) : undefined,
        });
      } finally {
        await tunnel.close();
      }
      await recordStep(db, deploymentId, "health", "done");
      if (compose) {
        await recordDeploymentService(db, deploymentId, compose.entry.name, "healthy", {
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

    if (remote) {
      if (target.kind !== "service" && (await applicationHasDomains(db, target.applicationId))) {
        if (server?.servesDomains) {
          await publishServerRoutes(remote.id).catch((error: unknown) => {
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`The proxy of ${server.name} did not accept the new route: ${reason}`);
          });
          trafficMoved = true;
          await log(`Traffic moved to the new container on ${server.name}.`);
        } else {
          await log(
            `${server?.name ?? remote.host} does not serve domains, so this application's are not reachable. Turn that on for it on the Servers page.`,
          );
        }
        // A route left from a local deployment would still point at a port here.
        await publishDomainRoutes();
      }
    } else if (
      (target.kind === "web" || target.kind === "compose") &&
      (await applicationHasDomains(db, target.applicationId))
    ) {
      await publishDomainRoutes({ strict: true });
      trafficMoved = true;
      await log("Traffic moved to the new container.");
      // The version before this one may have run on another server.
      requestRemoteProxyUpdate();
    }

    // Traffic has moved; the swap is done and is recorded before anything
    // destructive happens, so a failure below cannot mark the deployment as
    // failed after it is already serving.
    await recordStep(db, deploymentId, "swap", "done");
    deployed = true;

    // Older containers go now — after the route points at the new one. A
    // failure here leaves a stray container, not a broken deployment. A stack
    // stops in reverse start order, so a dependent goes before what it needs.
    try {
      const keep = new Set<string>();
      if (compose) for (const container of compose.containers.values()) keep.add(container.id);
      else if (containerId) keep.add(containerId);
      if (trafficMoved) await letRequestsFinish(runtime.client, target.applicationId, keep, log);
      await stopPreviousContainers(
        runtime.client,
        target.applicationId,
        keep,
        compose?.plan.startOrder ?? [],
        log,
      );
    } catch (error) {
      await log(
        `Could not stop every previous container: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } catch (error) {
    let message = error instanceof Error ? error.message : "The deployment failed.";
    // Asked before the container goes. "Did not answer" alone would send the
    // operator to look for a bug that is a limit.
    const started = compose
      ? [...compose.containers].map(([service, container]) => ({ service, id: container.id }))
      : containerId
        ? [{ service: target.applicationName, id: containerId }]
        : [];
    for (const { service, id } of started) {
      const stop = await whyContainerStopped(runtime.client, id).catch(() => null);
      if (!stop) continue;
      message += stop.outOfMemory
        ? ` The container ran out of memory: its limit is ${target.memoryMb} MB. Raise it in the application's settings.`
        : ` ${service} does not stay up${
            stop.exitCode === null ? "" : `: it stops with exit code ${stop.exitCode}`
          }. Its last output is in the deployment log.`;
      break;
    }
    // What the application wrote goes with its container, and it is the first
    // thing anyone asks for.
    if (error instanceof ContainerStoppedError) {
      await logOutput(compose?.failingService ?? target.applicationName, error.output, log);
    }
    for (const { service, id } of started) {
      await logOutput(service, await readContainerOutput(runtime.client, id), log);
    }
    // A dropped SSH connection rejects every in-flight API call, including the
    // cleanup calls on the same client. Reconnect once — the cache evicted the
    // dead connection — and remove what this run created, so the host is left
    // as the previous deployment had it and a retry starts clean. A failure
    // while building created nothing, so it does not pay for a second connect.
    const remoteCleanup = remote !== null && currentStep !== "image";
    const reconnected = remoteCleanup ? await reconnectForCleanup(remote, log) : null;
    const cleanup = reconnected ?? runtime.client;
    if (compose) {
      // Every container this deployment created goes, in reverse start order.
      // The previous stack keeps the traffic; the named volumes are data and
      // stay.
      await failComposeStack(db, cleanup, deploymentId, compose, message, log);
      containerId = null;
    } else if (containerId) {
      await stopAndRemove(cleanup, containerId).catch(() => undefined);
      containerId = null;
    }
    if (remote && remoteCleanup) {
      const name = containerName(target.applicationSlug, deploymentId);
      if (reconnected) {
        // The id is only known when create() returned; a start() that failed
        // still left a container behind, and its name is deterministic.
        await removeLeftoverByName(reconnected, name, remote, log);
      } else {
        await log(
          `The container ${name} may still exist on ${remote.host}: the connection could not be re-established to remove it. The next deployment adopts or replaces it by name.`,
        );
      }
    }
    // The previous version may have been stopped for this one, by this run or by
    // a worker that died during it.
    let resumed = false;
    let outcome = message;
    try {
      resumed = await resumePreviousVersion(db, cleanup, target.applicationId, deploymentId, log);
    } catch (resumeError) {
      const reason = resumeError instanceof Error ? resumeError.message : String(resumeError);
      outcome = `${message} The previous version could not be started again, so nothing is serving: ${reason}`;
    }
    await recordStep(db, deploymentId, currentStep, "failed", { error: message }).catch(
      () => undefined,
    );
    await log(`Failed: ${outcome}`);
    void notifyFailure({
      applicationName: target.applicationName,
      applicationId: target.applicationId,
      deploymentId,
      error: outcome,
    });
    await transitionDeployment(
      db,
      deploymentId,
      ["building", "deploying", "healthcheck", "running"],
      "failed",
      { error: outcome, finishedAt: new Date() },
    );
    // A deployment that failed after it was promoted must stop being the
    // route's answer: the previous deployment is still `running`, so
    // republishing hands the domain back to the container that never stopped.
    if (resumed) await followRestartedVersion(deploymentId);
    if (promoted || resumed) {
      await publishDomainRoutes();
      requestRemoteProxyUpdate();
    }
  } finally {
    if (contextDir) await rm(contextDir, { recursive: true, force: true }).catch(() => undefined);
    // After everything else, and after a failure too: that one built an image
    // nothing will ever run.
    const removed = await removeImages(runtime.client, target.applicationId);
    if (removed > 0) {
      await log(
        `Removed ${removed} unused image${removed === 1 ? "" : "s"}. The last ${IMAGES_KEPT} versions stay for a rollback.`,
      ).catch(() => undefined);
    }
    if (deployed) {
      await enqueueDeploymentScan(db, deploymentId)
        .then((scanId) => {
          if (scanId) return log("Queued an image vulnerability scan for this deployment.");
          return undefined;
        })
        .catch((error: unknown) =>
          log(
            `The automatic image scan was not queued: ${error instanceof Error ? error.message : String(error)}`,
          ).catch(() => undefined),
        );
    }
  }
}

/** Copies a container's last lines into the deployment's own log. */
async function logOutput(
  service: string,
  lines: string[],
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  if (lines.length === 0) {
    await log(`${service} wrote nothing before it was removed.`);
    return;
  }
  await log(`Last output of ${service}:`);
  for (const line of lines) await log(`  | ${line}`);
}

/** A container that was started again publishes another port; store it now. */
async function followRestartedVersion(deploymentId: string): Promise<void> {
  // The periodic check does the same within seconds if this one fails.
  await syncPublishedPorts().catch((error: unknown) =>
    console.error(
      `[enerthya-worker] could not read the ports after ${deploymentId}: ${error instanceof Error ? error.message : String(error)}`,
    ),
  );
}

/**
 * Puts the previous version back for a deployment that was marked failed from
 * outside its run: the worker died, or the queue gave up on the job. Without
 * this an application that keeps data would stay stopped until someone deploys.
 */
export async function recoverPreviousVersion(deploymentId: string): Promise<void> {
  const db = getDb();
  const target = await selectDeploymentTarget(db, deploymentId);
  if (!target) return;
  const result = await withApplicationLock(
    db,
    target.applicationId,
    async () => {
      const server = await resolveDeploymentServer(db, target);
      const runtime = await connectServerRuntime(
        server && !server.isLocal ? serverTransport(server) : null,
      );
      if (!runtime) return false;
      return resumePreviousVersion(db, runtime.client, target.applicationId, deploymentId, (line) =>
        appendDeploymentLog(db, deploymentId, line).catch(() => undefined),
      );
    },
    { waitMs: 60_000 },
  );
  if (result.locked && result.value) {
    await followRestartedVersion(deploymentId);
    await publishDomainRoutes();
    requestRemoteProxyUpdate();
  }
}

/**
 * Fails a deployment that has not created anything yet. The row is in
 * `building`; the previous container was never touched.
 */
async function failBeforeWork(
  db: Database,
  deploymentId: string,
  log: (line: string) => Promise<unknown>,
  error: unknown,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await log(message);
  await transitionDeployment(db, deploymentId, ["building"], "failed", {
    error: message,
    finishedAt: new Date(),
  });
}

/**
 * The server row this deployment was placed on, or null for this machine. A
 * deployment records its own server because an application can be moved; an
 * older row without one falls back to the application's placement.
 */
async function resolveDeploymentServer(
  db: Database,
  target: DeploymentTarget,
): Promise<DeployServer | null> {
  const serverId = target.deploymentServerId ?? target.applicationServerId;
  if (!serverId) return null;
  const server = await selectDeployServer(db, serverId);
  if (!server) {
    throw new Error(
      "The server this deployment was queued for no longer exists. Nothing was attempted.",
    );
  }
  return server;
}

/**
 * A value that identifies the host an image lives on: the local machine is one
 * host whatever row names it, and a remote host is its row id. Comparing raw
 * row ids would call the local host two different hosts after a legacy row.
 */
async function imageHost(db: Database, serverId: string | null): Promise<string> {
  if (!serverId) return "local";
  const row = await selectDeployServer(db, serverId);
  return row && !row.isLocal ? row.id : "local";
}

/**
 * A dropped SSH connection takes every in-flight API call with it, including
 * the cleanup calls. Evicting the dead client and connecting again is what
 * lets a failed remote deployment remove the container it half-created; when
 * the host is still unreachable the caller records that instead of claiming
 * a clean host.
 */
async function reconnectForCleanup(
  remote: ServerTarget,
  log: (line: string) => Promise<unknown>,
): Promise<RuntimeConnection["client"] | null> {
  try {
    await closeServerRuntime(remote.id);
    const runtime = await connectServerRuntime(remote);
    if (!runtime) return null;
    await log(`Reconnected to ${remote.host} to remove what this run created.`);
    return runtime.client;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await log(`Could not reconnect to ${remote.host} to clean up: ${message}`);
    return null;
  }
}

/** Removes a container by its deterministic name, when the id is not enough. */
async function removeLeftoverByName(
  client: RuntimeConnection["client"],
  name: string,
  remote: ServerTarget,
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  const existing = await client
    .getContainer(name)
    .inspect()
    .catch(() => null);
  if (!existing) return;
  await client
    .getContainer(name)
    .remove({ force: true })
    .catch(() => undefined);
  await log(`Removed the half-created container ${name} from ${remote.host}.`);
}

/**
 * A service is ready when its process is still alive after it had time to
 * crash. The runtime restarts a container that exits, so the check looks at
 * the current state rather than trusting that start() returning meant success.
 */
/**
 * How long a background process has to stay up to count as started. One look
 * right after the start finds a process that is about to exit still running.
 */
const SERVICE_SETTLE_MS = 5_000;

/** Waits until a container has been running, without a restart, for `settleMs`. */
async function waitForRunning(
  client: RuntimeConnection["client"],
  containerId: string,
  timeoutMs: number,
  settleMs = 0,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let since: number | null = null;
  let restarts = 0;
  let last = "unknown";
  while (Date.now() < deadline) {
    const info = await client
      .getContainer(containerId)
      .inspect()
      .catch(() => null);
    if (info?.State?.Running && !info.State.Restarting) {
      if (since === null || info.RestartCount !== restarts) {
        since = Date.now();
        restarts = info.RestartCount;
      }
      if (Date.now() - since >= settleMs) return;
    } else {
      since = null;
    }
    last = info?.State?.Status ?? "unknown";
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
      async () => publishRoutes(adminUrl, await localProxyRoutes(getDb())),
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

/** Registry host normalized the way Docker expects it in authconfig. */
function normalizeRegistryHost(host: string): string {
  const value = host.trim().replace(/\/$/, "");
  if (/^(docker\.io|index\.docker\.io|registry-1\.docker\.io)$/i.test(value)) {
    return "https://index.docker.io/v1/";
  }
  return value;
}

/** Credentials for this image's registry, or null when the app has none or another registry. */
function registryAuthFor(target: DeploymentTarget, image: string): RegistryAuth | null {
  if (!target.registryUsername || !target.registryTokenEncrypted) return null;
  const imageAddress = registryServerAddress(image);
  const address = target.registryHost
    ? normalizeRegistryHost(target.registryHost)
    : target.dockerImage
      ? registryServerAddress(target.dockerImage)
      : null;
  if (!address || normalizeRegistryHost(address) !== normalizeRegistryHost(imageAddress))
    return null;
  return {
    username: target.registryUsername,
    password: decryptSecret(target.registryTokenEncrypted),
    serveraddress: address,
  };
}

async function pullWithRegistry(
  client: RuntimeConnection["client"],
  target: DeploymentTarget,
  image: string,
): Promise<void> {
  const auth = registryAuthFor(target, image);
  if (auth) await pullImage(client, image, auth);
  else await pullImage(client, image);
}

async function prepareImage(
  runtime: RuntimeConnection,
  target: DeploymentTarget,
  deploymentId: string,
  onContext: (dir: string) => void,
  buildArgs: Record<string, string>,
  log: (line: string) => Promise<unknown>,
  openDaemon: () => ReturnType<typeof openDaemonSocket>,
): Promise<string> {
  // A rollback decided the image when the deployment was queued: rebuild
  // nothing, run exactly what served before.
  if (target.presetImage) {
    // A rollback to an image this host already built must not need a registry.
    if (!(await imageExists(runtime.client, target.presetImage))) {
      await pullWithRegistry(runtime.client, target, target.presetImage);
    }
    return target.presetImage;
  }

  if (target.sourceType === "image") {
    if (!target.dockerImage) throw new Error("The application has no image reference.");
    if (!(await imageExists(runtime.client, target.dockerImage))) {
      await pullWithRegistry(runtime.client, target, target.dockerImage);
    }
    return target.dockerImage;
  }

  if (!target.gitUrl) throw new Error("The application has no repository URL.");
  if (target.buildType === "docker-compose") {
    throw new Error("Only a Compose stack builds from docker-compose.yml. Choose another build.");
  }

  const dir = await mkdtemp(join(tmpdir(), "enerthya-"));
  onContext(dir);
  const privateKey = target.deployKeyEncrypted
    ? decryptSecret(target.deployKeyEncrypted)
    : undefined;
  const commitSha = await cloneRepository(target.gitUrl, target.gitBranch, dir, privateKey);
  await setDeploymentSource(getDb(), deploymentId, { commitSha });

  const image = imageTagFor(target.applicationSlug, deploymentId);
  const labels = { [APPLICATION_LABEL]: target.applicationId };
  if (target.buildType === "nixpacks") {
    const build = await prepareNixpacksBuild(deploymentId, dir, buildArgs);
    await log("Nixpacks plan:");
    for (const line of build.summary) await log(`  ${line}`);
    await buildImage(
      runtime.client,
      build.contextDir,
      image,
      build.dockerfile,
      build.buildArgs,
      labels,
    );
    return image;
  }
  if (target.buildType === "railpack") {
    if (runtime.kind === "podman") {
      throw new Error(
        "Railpack needs Docker's BuildKit and this runtime is Podman. Choose Nixpacks or a Dockerfile.",
      );
    }
    const { plan, summary } = await readRailpackPlan(deploymentId, dir, buildArgs);
    await log("Railpack plan:");
    for (const line of summary) await log(`  ${line}`);
    const daemon = await openDaemon();
    try {
      await buildRailpackImage({
        daemonHost: daemon.host,
        ownBuilder: !(await storesImagesInContainerd(runtime.client)),
        contextDir: dir,
        plan,
        image,
        cacheKey: target.applicationId,
        labels,
        variables: buildArgs,
      });
    } finally {
      await daemon.close();
    }
    return image;
  }
  await buildImage(runtime.client, dir, image, "Dockerfile", buildArgs, labels);
  return image;
}

/** What the worker learned from the compose file for this deployment. */
type ComposeDeployment = {
  plan: ComposePlan;
  services: ComposeService[];
  entry: ComposeService;
  /** Volume name in the file → the Docker volume that holds it. */
  volumes: Map<string, string>;
  /** Service name → the image this run starts, filled before anything starts. */
  images: Map<string, string>;
  /** Containers this deployment created or adopted, in start order. */
  containers: Map<string, { id: string; hostPort: number }>;
  /** The service the run is working on, so a failure names the right row. */
  failingService: string | null;
  file: string;
};

/**
 * Clones the repository, reads its Compose file and writes the plan. Nothing
 * has been created at this point: a file with issues fails here, before a
 * network or a container exists. Every service gets a `pending` row before an
 * image is built, so the panel can show the whole stack from the start.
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
  const plan = planStack(stack, { slug: target.applicationSlug, deploymentId });
  const entry = stack.services.find((service) => service.name === stack.entry);
  if (!entry) throw new Error("The compose plan produced no entry service.");

  await insertDeploymentServices(
    getDb(),
    deploymentId,
    stack.services.map((service) => ({ service: service.name })),
  );
  const names = stack.services.map((service) => service.name).join(", ");
  await log(
    `Compose file: ${file} (${stack.services.length} service${stack.services.length === 1 ? "" : "s"}: ${names}; entry ${entry.name}).`,
  );
  return {
    dir,
    deployment: {
      plan,
      services: stack.services,
      entry,
      volumes: new Map(),
      images: new Map(),
      containers: new Map(),
      failingService: null,
      file,
    },
  };
}

/**
 * Builds every service with a `build` context and pulls every service that only
 * names an `image`, before anything starts. A rollback's image replaces the
 * entry's, exactly as a single-service stack does; the rest still build or pull.
 */
async function prepareComposeImages(
  db: Database,
  runtime: RuntimeConnection,
  target: DeploymentTarget,
  deploymentId: string,
  checkoutDir: string,
  deployment: ComposeDeployment,
  buildArgs: Record<string, string>,
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  const root = resolve(checkoutDir);
  // One image per service needs one tag per service; a single-service stack
  // keeps the tag earlier deployments recorded, so its rollback still works.
  const multi = deployment.services.length > 1;

  for (const service of deployment.services) {
    deployment.failingService = service.name;

    if (target.presetImage && service.name === deployment.entry.name) {
      // A rollback to an image this host already built must not need a registry.
      if (!(await imageExists(runtime.client, target.presetImage))) {
        await pullWithRegistry(runtime.client, target, target.presetImage);
      }
      deployment.images.set(service.name, target.presetImage);
      await log(`Rollback: running ${service.name} from ${target.presetImage}.`);
      continue;
    }

    if (service.build) {
      const contextDir = resolve(root, service.build.context);
      if (contextDir !== root && !contextDir.startsWith(`${root}${sep}`)) {
        throw new Error(`The build context for ${service.name} is outside the repository.`);
      }
      const image = `${imageTagFor(target.applicationSlug, deploymentId)}${multi ? `-${service.name}` : ""}`;
      await recordDeploymentService(db, deploymentId, service.name, "building").catch(
        () => undefined,
      );
      await buildImage(
        runtime.client,
        contextDir,
        image,
        service.build.dockerfile ?? "Dockerfile",
        buildArgs,
        { [APPLICATION_LABEL]: target.applicationId },
      );
      deployment.images.set(service.name, image);
      await log(`Built ${service.name}: ${image}.`);
      continue;
    }

    if (!service.image) {
      throw new Error(`The compose service ${service.name} has neither an image nor a build.`);
    }
    // There is no "pull unless present" helper beyond this pair, so the compose
    // path uses the same imageExists + pullImage an image-backed app takes.
    if (!(await imageExists(runtime.client, service.image))) {
      await pullWithRegistry(runtime.client, target, service.image);
    }
    deployment.images.set(service.name, service.image);
  }
}

/**
 * Starts every service of a planned stack, in the order the file asked for.
 *
 * The network and every named volume exist before the first container does, so
 * a service never starts into a missing dependency. A service whose
 * `depends_on` entry asked for `condition: service_healthy` waits for that
 * dependency's own health check; a plain `depends_on` only waits for it to be
 * running. A service without a health check stays `starting` — "started" is
 * not "ready", and the rows say which one the file asked for.
 */
async function startComposeStack(
  db: Database,
  runtime: RuntimeConnection,
  target: DeploymentTarget,
  deploymentId: string,
  deployment: ComposeDeployment,
  runtimeEnv: string[],
  networks: string[],
  log: (line: string) => Promise<unknown>,
): Promise<{ containerId: string; hostPort: number }> {
  const client = runtime.client;
  const labels = { "enerthya.managed": "true", "enerthya.application": target.applicationId };

  // Nothing has started yet: a failure here belongs to the entry, not to a
  // service whose image happened to be prepared last.
  deployment.failingService = null;

  // The network is per deployment and the volumes per application: a new stack
  // starts on its own, and its data outlives both.
  await ensureNetwork(client, deployment.plan.network, labels);
  for (const [name, volume] of deployment.volumes) {
    await ensureVolume(client, volume, labels);
    await log(`Volume ${name}: ${volume}.`);
  }

  let entry: { id: string; hostPort: number } | null = null;
  for (const serviceName of deployment.plan.startOrder) {
    const service = deployment.services.find((candidate) => candidate.name === serviceName);
    const planned = deployment.plan.containers.find(
      (candidate) => candidate.service === serviceName,
    );
    if (!service || !planned) {
      throw new Error(`The plan names a service the file does not declare: ${serviceName}.`);
    }
    deployment.failingService = serviceName;

    for (const dependency of service.dependsOn) {
      await waitForDependency(runtime, deployment, dependency, log);
    }

    const image = deployment.images.get(service.name);
    if (!image) throw new Error(`The compose service ${service.name} has no image to run.`);

    const container = await ensureServiceContainer(
      runtime,
      target,
      deploymentId,
      deployment,
      service,
      planned,
      image,
      runtimeEnv,
      networks,
      log,
    );
    deployment.containers.set(serviceName, container);
    await recordDeploymentService(db, deploymentId, serviceName, "starting", {
      containerId: container.id,
    });
    await log(`Service ${serviceName} started: ${container.id.slice(0, 12)}.`);

    if (service.healthcheck) {
      // Waiting here means a dependent never sees a container that is up but
      // not usable yet.
      await log(`Waiting for ${serviceName} to pass its health check.`);
      await waitForContainerHealthy(client, container.id, {
        timeoutMs: composeHealthTimeoutMs(service),
      });
      // The entry becomes `healthy` in the health step, once its HTTP check
      // passes; recording it here would say "ready" before traffic can move.
      if (!planned.entry) {
        await recordDeploymentService(db, deploymentId, serviceName, "healthy");
        await log(`Service ${serviceName} is healthy.`);
      }
    }

    if (planned.entry) entry = container;
  }

  if (!entry) throw new Error("The compose plan produced no entry container.");
  // The entry's HTTP poll is the swap's own gate and stays where it was, in the
  // health step; this only guarantees every service is up first.
  return { containerId: entry.id, hostPort: entry.hostPort };
}

/**
 * Waits for one `depends_on` entry. `service_healthy` asks for the dependency's
 * compose health check; anything else only asks for it to be running. A file
 * that asked for healthy but declares no health check gets the weaker wait and
 * a line in the log, because there is nothing stronger to wait for.
 */
async function waitForDependency(
  runtime: RuntimeConnection,
  deployment: ComposeDeployment,
  dependency: { service: string; healthy: boolean },
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  const container = deployment.containers.get(dependency.service);
  if (!container) {
    throw new Error(`The service ${dependency.service} was not started before its dependent.`);
  }
  const service = deployment.services.find((candidate) => candidate.name === dependency.service);

  if (dependency.healthy && service?.healthcheck) {
    await log(`Waiting for ${dependency.service} to be healthy.`);
    await waitForContainerHealthy(runtime.client, container.id, {
      timeoutMs: composeHealthTimeoutMs(service),
    });
    return;
  }
  if (dependency.healthy) {
    await log(
      `${dependency.service} has no health check; waiting for it to be running, not healthy.`,
    );
  }
  await waitForRunning(runtime.client, container.id, 20_000);
}

/**
 * Creates one service's container unless the one this deployment already made
 * is still running. The name is deterministic, so a resumed deployment adopts
 * what survived instead of colliding with it.
 */
async function ensureServiceContainer(
  runtime: RuntimeConnection,
  target: DeploymentTarget,
  deploymentId: string,
  deployment: ComposeDeployment,
  service: ComposeService,
  planned: { service: string; name: string; entry: boolean },
  image: string,
  runtimeEnv: string[],
  networks: string[],
  log: (line: string) => Promise<unknown>,
): Promise<{ id: string; hostPort: number }> {
  const client = runtime.client;
  const containerPort = service.containerPorts[0] ?? target.port;
  const existing = await client
    .getContainer(planned.name)
    .inspect()
    .catch(() => null);
  if (existing) {
    const published = existing.NetworkSettings?.Ports?.[`${containerPort}/tcp`]?.[0]?.HostPort;
    // Only the entry publishes; a private service is usable as soon as it runs.
    const reusable = existing.State?.Running && (!planned.entry || !!published);
    if (reusable) {
      await log(`Service ${service.name} already running: ${existing.Id.slice(0, 12)}.`);
      return { id: existing.Id, hostPort: published ? Number(published) : 0 };
    }
    await stopAndRemove(client, existing.Id).catch(() => undefined);
  }

  return createAndStart(client, {
    name: planned.name,
    image,
    containerPort,
    publishPort: planned.entry,
    memoryMb: target.memoryMb,
    nanoCpus: nanoCpus(target),
    pidsLimit: 512,
    volumes: composeVolumeMounts(deployment.volumes, service),
    command: service.command ? ["/bin/sh", "-c", service.command] : undefined,
    network: deployment.plan.network,
    networkAliases: [service.name],
    joinNetworks: networks,
    healthcheck: service.healthcheck ?? undefined,
    labels: {
      "enerthya.managed": "true",
      "enerthya.application": target.applicationId,
      "enerthya.environment": target.environmentId,
      "enerthya.deployment": deploymentId,
      "enerthya.service": service.name,
    },
    env: mergeServiceEnvironment(runtimeEnv, service.environment),
  });
}

/**
 * Removes what a failed deployment created, in reverse start order, then the
 * network. Named volumes are not touched: they hold the application's data and
 * outlive both the failed and the working stack.
 *
 * The failing service records the error; every other service records `stopped`,
 * whether it had started or not. The previous stack was never touched.
 */
async function failComposeStack(
  db: Database,
  client: RuntimeConnection["client"],
  deploymentId: string,
  deployment: ComposeDeployment,
  message: string,
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  const created = [...deployment.containers.entries()].reverse();
  for (const [service, container] of created) {
    await log(`Removing service ${service} (${container.id.slice(0, 12)}).`);
    await stopAndRemove(client, container.id).catch(() => undefined);
  }
  await removeNetwork(client, deployment.plan.network);

  const failing = deployment.failingService ?? deployment.entry.name;
  for (const service of deployment.services) {
    if (service.name === failing) {
      await recordDeploymentService(db, deploymentId, service.name, "failed", {
        containerId: deployment.containers.get(service.name)?.id ?? null,
        error: message,
      }).catch(() => undefined);
    } else {
      await recordDeploymentService(db, deploymentId, service.name, "stopped").catch(
        () => undefined,
      );
    }
  }
}

/**
 * Stops the containers this deployment did not create — the previous stack —
 * in reverse start order. The labels say which service each one ran, which is
 * the only thing an old deployment leaves behind that names its order.
 */
async function stopPreviousContainers(
  client: RuntimeConnection["client"],
  applicationId: string,
  keep: Set<string>,
  startOrder: string[],
  log: (line: string) => Promise<unknown>,
): Promise<void> {
  const previous = (await listApplicationContainers(client, applicationId)).filter(
    (container) => !keep.has(container.id),
  );
  if (previous.length === 0) return;

  // Reverse start order: a dependent stops before the service it needs. A
  // container whose service is not in the order (a leftover from a file that
  // has since changed) sorts after the known ones.
  const rank = new Map(startOrder.map((name, index) => [name, index]));
  const ordered = [...previous].sort(
    (a, b) =>
      (rank.get(b.labels?.["enerthya.service"] ?? "") ?? -1) -
      (rank.get(a.labels?.["enerthya.service"] ?? "") ?? -1),
  );

  for (const container of ordered) {
    await log(`Stopping the previous container ${container.id.slice(0, 12)}.`);
    await stopAndRemove(client, container.id);
  }
}

/** How long the file's own health check may take: start period plus retries. */
function composeHealthTimeoutMs(service: ComposeService): number {
  const health = service.healthcheck;
  if (!health) return 120_000;
  const seconds = health.startPeriodSeconds + health.intervalSeconds * health.retries + 15;
  return Math.min(10 * 60_000, Math.max(30_000, seconds * 1000));
}
