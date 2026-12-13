import type { RuntimeConnection } from "@enerthya/core/runtime";
import {
  connectRuntime,
  connectToNetwork,
  ensureNetwork,
  removeNetwork,
} from "@enerthya/core/runtime";
import { environmentHasDatabase, getDb, selectDatabaseEnvironments } from "@enerthya/db";
import { logger } from "./log";

type Client = RuntimeConnection["client"];

const INTERVAL_MS = 5 * 60_000;

/**
 * The network an environment's applications share with its managed databases.
 * Containers resolve each other by name on it, so an application reaches a
 * database without knowing the host port, which moves on every restart.
 */
export function environmentNetworkName(environmentId: string): string {
  return `enerthya-env-${environmentId}`;
}

async function ensureEnvironmentNetwork(client: Client, environmentId: string): Promise<string> {
  const name = environmentNetworkName(environmentId);
  await ensureNetwork(client, name, {
    "enerthya.managed": "true",
    "enerthya.environment": environmentId,
  });
  return name;
}

/**
 * The networks a new application container joins before it starts. Only an
 * environment with a database has one: a Docker daemon runs out of address
 * ranges after about thirty networks.
 */
export async function applicationNetworks(
  client: Client,
  environmentId: string,
): Promise<string[]> {
  if (!(await environmentHasDatabase(getDb(), environmentId))) return [];
  return [await ensureEnvironmentNetwork(client, environmentId)];
}

/** Puts an environment's databases and its existing applications on its network. */
export async function attachEnvironment(
  client: Client,
  environmentId: string,
  databaseIds: string[],
): Promise<void> {
  const network = await ensureEnvironmentNetwork(client, environmentId);
  const containers = await client.listContainers({
    all: true,
    filters: { label: ["enerthya.managed=true"] },
  });
  for (const container of containers) {
    const labels = container.Labels ?? {};
    // A verification server holds a copy of the data and must stay isolated.
    if (labels["enerthya.verification"]) continue;
    const belongs =
      labels["enerthya.environment"] === environmentId ||
      databaseIds.includes(labels["enerthya.database"] ?? "");
    if (!belongs || container.NetworkSettings?.Networks?.[network]) continue;
    await connectToNetwork(client, network, container.Id);
  }
}

/**
 * Brings every environment to the state above, and drops the networks of the
 * ones without a database. Databases and applications from an earlier release
 * are connected here, without being recreated.
 */
export async function reconcileEnvironmentNetworks(): Promise<void> {
  const runtime = await connectRuntime();
  if (!runtime) return;
  const environments = await selectDatabaseEnvironments(getDb());

  for (const [environmentId, databaseIds] of environments) {
    try {
      await attachEnvironment(runtime.client, environmentId, databaseIds);
    } catch (error) {
      logger.warn(
        { environmentId, error: error instanceof Error ? error.message : String(error) },
        "could not connect the environment's containers to its databases",
      );
    }
  }

  const networks = await runtime.client.listNetworks({
    filters: { label: ["enerthya.environment"] },
  });
  for (const network of networks) {
    const environmentId = network.Labels?.["enerthya.environment"];
    // A network a container still uses is left alone by the runtime.
    if (environmentId && !environments.has(environmentId)) {
      await removeNetwork(runtime.client, network.Name);
    }
  }
}

export function startEnvironmentNetworks(): void {
  const run = () =>
    void reconcileEnvironmentNetworks().catch((error: unknown) =>
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "could not check the environment networks",
      ),
    );
  run();
  const timer = setInterval(run, INTERVAL_MS);
  timer.unref();
}
