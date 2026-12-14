import { connectRuntime } from "@enerthya/core/runtime";
import { getDb, updateDatabasePorts, updateDeploymentPorts } from "@enerthya/db";
import { logger } from "./log";
import { observePublishedPorts } from "./observed-ports";
import { publishAllRoutes, routesAreMissing } from "./proxy-server";

const INTERVAL_MS = 10_000;

/** Routes still have to be loaded for a port that is already stored. */
let publishPending = false;

/**
 * Records the host port every managed container publishes right now.
 *
 * The runtime picks a free port each time a container starts, not once when it
 * is created: a reboot, a crash or a manual restart moves it. The route table
 * is built from the stored port, so without this a domain points at a port
 * nobody answers, or at one another container has since been given.
 */
export async function syncPublishedPorts(): Promise<{
  deployments: string[];
  databases: string[];
}> {
  const runtime = await connectRuntime();
  if (!runtime) return { deployments: [], databases: [] };

  const { deployments, databases } = await observePublishedPorts(runtime.client);
  const db = getDb();
  return {
    deployments: await updateDeploymentPorts(db, deployments),
    databases: await updateDatabasePorts(db, databases),
  };
}

/** One pass: store what moved, then reload the routes if any did or the proxy lost them. */
export async function followPublishedPorts(): Promise<void> {
  const changed = await syncPublishedPorts();
  if (changed.deployments.length > 0) {
    publishPending = true;
    logger.warn({ deploymentIds: changed.deployments }, "containers restarted on another port");
  }
  if (changed.databases.length > 0) {
    logger.warn({ databaseIds: changed.databases }, "databases restarted on another port");
  }
  if (!publishPending && (await routesAreMissing())) {
    publishPending = true;
    logger.warn("the proxy restarted without its routes; loading them again");
  }
  // The flag outlives a failed publish: the ports are stored by then, so the
  // next pass would see no change and leave the proxy on the old ones.
  if (publishPending && (await publishAllRoutes())) publishPending = false;
}

export function startPortSync(): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await followPublishedPorts();
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "could not check the published ports",
      );
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), INTERVAL_MS);
  timer.unref();
}
