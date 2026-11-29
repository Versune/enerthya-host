import {
  EXAMPLE_REPLY_CHANNEL,
  EXAMPLE_REQUEST_CHANNEL,
  EXAMPLE_TITLE,
  type ExampleReply,
  type ExampleRequest,
} from "@enerthya/core/example-deployment";
import { connectRuntime, missingRuntimeMessage } from "@enerthya/core/runtime";
import { getDb, listenToChannel, notifyChannel, selectRunningExample } from "@enerthya/db";
import { logger } from "./log";

async function preview(
  organizationId: string,
  deploymentId: string,
): Promise<typeof EXAMPLE_TITLE> {
  const target = await selectRunningExample(getDb(), organizationId, deploymentId);
  if (!target?.hostPort || !target.containerId) {
    throw new Error("The example deployment is no longer running.");
  }
  const runtime = await connectRuntime(process.env, { timeoutMs: 1_500 });
  if (!runtime) throw new Error(missingRuntimeMessage());

  const container = await runtime.client.getContainer(target.containerId).inspect();
  const binding = container.NetworkSettings?.Ports?.["80/tcp"]?.[0];
  if (
    !container.State?.Running ||
    binding?.HostIp !== "127.0.0.1" ||
    Number(binding.HostPort) !== target.hostPort
  ) {
    throw new Error("The example container is no longer serving on its recorded port.");
  }

  const response = await fetch(`http://127.0.0.1:${target.hostPort}/`, {
    redirect: "error",
    signal: AbortSignal.timeout(2_000),
  });
  const body = response.body?.getReader();
  if (!body) throw new Error("The example container returned an empty response.");

  // Inspect only the beginning of the expected page. Container HTML never
  // crosses into the authenticated panel origin.
  let text = "";
  let remaining = 2_048;
  const decoder = new TextDecoder();
  try {
    if (response.ok && response.headers.get("content-type")?.startsWith("text/html")) {
      while (remaining > 0) {
        const { done, value } = await body.read();
        if (done) break;
        const chunk = value.subarray(0, remaining);
        remaining -= chunk.length;
        text += decoder.decode(chunk, { stream: true });
        if (text.includes(`<h1>${EXAMPLE_TITLE}</h1>`)) return EXAMPLE_TITLE;
      }
    }
  } finally {
    void body.cancel().catch(() => undefined);
  }
  throw new Error("The container did not return the expected NGINX welcome page.");
}

export function startExampleServer(databaseUrl: string, ready: () => Promise<boolean>) {
  const db = getDb();

  return listenToChannel(databaseUrl, EXAMPLE_REQUEST_CHANNEL, (payload) => {
    void (async () => {
      const { id, organizationId, deploymentId } = JSON.parse(payload) as ExampleRequest;
      const reply: ExampleReply = { id };
      try {
        if (deploymentId) {
          reply.title = await preview(organizationId, deploymentId);
        } else {
          if (!(await ready())) throw new Error("The worker is not consuming deployment jobs.");
          const runtime = await connectRuntime(process.env, { timeoutMs: 2_000 }).catch(() => null);
          if (!runtime) throw new Error(missingRuntimeMessage());
        }
      } catch (error) {
        reply.error = error instanceof Error ? error.message : "The example worker request failed.";
        if (deploymentId) logger.warn({ deploymentId, err: reply.error }, "example preview failed");
      }
      await notifyChannel(db, EXAMPLE_REPLY_CHANNEL, JSON.stringify(reply));
    })().catch((error: unknown) => logger.error({ err: error }, "example request failed"));
  });
}
