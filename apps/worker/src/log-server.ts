import { boundLogLine, streamContainerLogs } from "@enerthya/core/runtime";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  notifyChannel,
  selectDeploymentContainer,
} from "@enerthya/db";
import { connectContainerHost } from "./server-runtime";

const MAX_FOLLOW_MS = 5 * 60_000;
const MAX_FOLLOWERS = 20;

/**
 * The panel cannot reach the runtime, so it asks for container output over a
 * Postgres channel and the worker tails the container, publishing each line
 * back on another one. One request, one follower, stopped after five minutes so
 * a forgotten browser tab cannot hold a stream forever.
 */
export function startLogServer(databaseUrl: string): ChannelListener {
  const db = getDb();
  // One follower per deployment: a reopened tab or a retried request reuses
  // the stream instead of starting another Docker follower. The cap bounds how
  // many deployments are tailed at once.
  const followers = new Map<string, ReturnType<typeof setTimeout>>();

  return listenToChannel(databaseUrl, "container_log_request", (deploymentId) => {
    void (async () => {
      const row = await selectDeploymentContainer(db, deploymentId).catch(() => null);
      if (!row?.containerId) {
        await notifyChannel(
          db,
          "container_log",
          JSON.stringify({ id: deploymentId, line: "[enerthya] No container to read." }),
        );
        return;
      }

      const runtime = await connectContainerHost(row.containerId).catch((error: Error) => error);
      if (runtime instanceof Error) {
        await notifyChannel(
          db,
          "container_log",
          JSON.stringify({ id: deploymentId, line: `[enerthya] ${runtime.message}` }),
        );
        return;
      }

      if (followers.has(deploymentId)) return;
      if (followers.size >= MAX_FOLLOWERS) {
        await notifyChannel(
          db,
          "container_log",
          JSON.stringify({ id: deploymentId, line: "[enerthya] Too many log viewers." }),
        );
        return;
      }

      const stop = streamContainerLogs(runtime.client, row.containerId, (line) => {
        void notifyChannel(
          db,
          "container_log",
          JSON.stringify({ id: deploymentId, line: boundLogLine(line) }),
        );
      });
      const timer = setTimeout(() => {
        stop();
        followers.delete(deploymentId);
      }, MAX_FOLLOW_MS);
      timer.unref();
      followers.set(deploymentId, timer);
    })();
  });
}
