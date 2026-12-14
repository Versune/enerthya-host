import type { RuntimeConnection } from "@enerthya/core/runtime";
import type { PublishedDeploymentPort, PublishedPort } from "@enerthya/db";

/**
 * The host port every managed container of one runtime publishes right now.
 * Stopped containers publish nothing and are not listed.
 */
export async function observePublishedPorts(
  client: RuntimeConnection["client"],
): Promise<{ deployments: PublishedDeploymentPort[]; databases: PublishedPort[] }> {
  const containers = await client.listContainers({
    filters: { label: ["enerthya.managed=true"] },
  });
  const deployments: PublishedDeploymentPort[] = [];
  const databases: PublishedPort[] = [];
  for (const container of containers) {
    const labels = container.Labels ?? {};
    // A verification server carries its database's data, not its address.
    if (labels["enerthya.verification"]) continue;
    const port = container.Ports?.find((entry) => entry.PublicPort)?.PublicPort;
    if (!port) continue;
    const deployment = labels["enerthya.deployment"];
    const database = labels["enerthya.database"];
    if (deployment) deployments.push({ id: deployment, containerId: container.Id, port });
    else if (database) databases.push({ id: database, port });
  }
  return { deployments, databases };
}
