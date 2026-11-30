import { randomUUID } from "node:crypto";
import {
  EXAMPLE_REPLY_CHANNEL,
  EXAMPLE_REQUEST_CHANNEL,
  type ExampleReply,
  type ExampleRequest,
} from "@enerthya/core/example-deployment";
import { enqueueDeployment } from "@enerthya/core/queue";
import {
  getDb,
  listenToChannel,
  notifyChannel,
  reserveExampleDeployment,
  selectExampleDeployment,
} from "@enerthya/db";
import { acquireListenerSlot } from "@/lib/listener-cap";

export function readExampleDeployment(organizationId: string) {
  return selectExampleDeployment(getDb(), organizationId);
}

export async function askExampleWorker(
  organizationId: string,
  deploymentId?: string,
): Promise<ExampleReply | null> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return null;
  const release = acquireListenerSlot();
  if (!release) return null;
  const request: ExampleRequest = { id: randomUUID(), organizationId, deploymentId };

  return new Promise((resolve) => {
    const listener = listenToChannel(databaseUrl, EXAMPLE_REPLY_CHANNEL, (payload) => {
      try {
        const reply = JSON.parse(payload) as ExampleReply;
        if (reply.id === request.id) finish(reply);
      } catch {
        // Another notification may have used this channel.
      }
    });
    let settled = false;
    const timer = setTimeout(() => finish(null), 5_000);

    function finish(reply: ExampleReply | null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void listener.close();
      release?.();
      resolve(reply);
    }

    void listener.ready
      .then(() => {
        if (settled) return;
        return notifyChannel(getDb(), EXAMPLE_REQUEST_CHANNEL, JSON.stringify(request));
      })
      .catch(() => finish(null));
  });
}

export class ExampleUnavailableError extends Error {}

export async function startExampleDeployment(organizationId: string, previousId: string | null) {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    throw new ExampleUnavailableError("Set REDIS_URL on the panel to enable the deployment queue.");
  }

  const current = await readExampleDeployment(organizationId);
  if (
    current &&
    (["building", "deploying", "healthcheck", "running"].includes(current.status) ||
      (current.status !== "queued" && current.id !== previousId))
  )
    return current;

  const worker = await askExampleWorker(organizationId);
  if (!worker) {
    throw new ExampleUnavailableError(
      "The deploy worker did not answer. Start the worker or enable the runtime profile, then try again.",
    );
  }
  if (worker.error) throw new ExampleUnavailableError(worker.error);

  const deployment = await reserveExampleDeployment(getDb(), organizationId, previousId);
  if (deployment.status === "queued") {
    try {
      await enqueueDeployment(redisUrl, deployment.id, { failFast: true });
    } catch (error) {
      console.error(
        "Example deployment queue did not confirm delivery",
        deployment.id,
        error instanceof Error ? error.name : "Error",
      );
      // Redis may have accepted the job even if its reply was lost. Keep the
      // attempt queued so a retry can submit the same BullMQ job ID.
      throw new ExampleUnavailableError(
        "The queue did not confirm delivery. Check the panel's Redis connection and retry the queue.",
      );
    }
  }
  return deployment;
}
