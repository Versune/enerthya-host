import type { RuntimeConnection } from "@enerthya/core/runtime";
import { stopAndRemove } from "@enerthya/core/runtime";
import { type Database, selectServingDeployment } from "@enerthya/db";

type Client = RuntimeConnection["client"];
type Log = (line: string) => Promise<unknown>;

/** A database needs longer than a web server to write down what it holds. */
const STOP_SECONDS = 30;

/**
 * How long the previous version stays up after the traffic has moved. The proxy
 * lets the requests it already accepted finish, but a version that is stopped
 * under them turns every one into a 502.
 */
const DRAIN_MS = 5_000;

async function containersOf(client: Client, applicationId: string) {
  const containers = await client.listContainers({
    all: true,
    filters: { label: [`enerthya.application=${applicationId}`] },
  });
  // Oldest first: the order they were started in, dependencies before dependents.
  return containers.sort((a, b) => a.Created - b.Created);
}

/**
 * Stops the version that is serving, without removing it, so the new one is the
 * only writer of the application's data. Two processes on one volume can
 * corrupt it, and that is worth a short interruption. A container that does not
 * stop fails the deployment before the new version starts.
 */
export async function pausePreviousVersion(
  client: Client,
  applicationId: string,
  deploymentId: string,
  log: Log,
): Promise<void> {
  const running = (await containersOf(client, applicationId)).filter(
    (container) =>
      container.Labels?.["enerthya.deployment"] !== deploymentId &&
      !["created", "exited", "dead"].includes(container.State),
  );
  if (running.length === 0) return;

  await log(
    "This application keeps data, so the previous version stops before the new one starts.",
  );
  for (const container of running.reverse()) {
    try {
      await client.getContainer(container.Id).stop({ t: STOP_SECONDS });
    } catch (error) {
      // 304: already stopped. 404: already gone.
      const { statusCode } = error as { statusCode?: number };
      if (statusCode !== 304 && statusCode !== 404) throw error;
    }
  }
}

/**
 * Puts the previous version back after a failed deployment. It asks the runtime
 * what is stopped instead of remembering what was paused, so it also works for
 * a worker that resumes a deployment another one started. Returns whether
 * anything had to be started.
 */
export async function resumePreviousVersion(
  db: Database,
  client: Client,
  applicationId: string,
  deploymentId: string,
  log: Log,
): Promise<boolean> {
  const servingId = await selectServingDeployment(db, applicationId, deploymentId);
  if (!servingId) return false;

  const containers = await containersOf(client, applicationId);
  const stopped = containers.filter(
    (container) =>
      container.Labels?.["enerthya.deployment"] === servingId && container.State === "exited",
  );
  if (stopped.length === 0) return false;

  // Whatever the failed version left must be gone before the old one writes.
  for (const container of containers) {
    if (container.Labels?.["enerthya.deployment"] === deploymentId) {
      await stopAndRemove(client, container.Id);
    }
  }
  for (const container of stopped) await client.getContainer(container.Id).start();
  await log("The previous version is running again.");
  return true;
}

/** Gives the requests the previous version is still answering time to finish. */
export async function letRequestsFinish(
  client: Client,
  applicationId: string,
  keep: ReadonlySet<string>,
  log: Log,
): Promise<void> {
  const answering = (await containersOf(client, applicationId)).some(
    (container) => container.State === "running" && !keep.has(container.Id),
  );
  if (!answering) return;
  await log(
    `Waiting ${DRAIN_MS / 1000} seconds for requests the previous version is still answering.`,
  );
  await new Promise((resolve) => setTimeout(resolve, DRAIN_MS));
}
