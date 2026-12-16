import { boundLogLine, streamContainerLogs } from "@enerthya/core/runtime";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  selectDeploymentContainer,
} from "@enerthya/db";
import { createOrderedNotifier } from "./ordered-notifier";
import { connectContainerHost } from "./server-runtime";

const MAX_FOLLOW_MS = 5 * 60_000;
const MAX_FOLLOWERS = 20;
/** Past this many unsent lines the rest are counted, not kept. */
const MAX_WAITING_LINES = 1000;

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
  const starting = new Set<string>();

  return listenToChannel(databaseUrl, "container_log_request", (deploymentId) => {
    void (async () => {
      const output = createOrderedNotifier(db, "container_log");
      const say = (line: string) => output.send({ id: deploymentId, line });

      if (followers.has(deploymentId) || starting.has(deploymentId)) return;
      starting.add(deploymentId);
      try {
        const row = await selectDeploymentContainer(db, deploymentId).catch(() => null);
        if (!row?.containerId) return await say("[enerthya] No container to read.");

        const runtime = await connectContainerHost(row.containerId).catch((error: Error) => error);
        if (runtime instanceof Error) return await say(`[enerthya] ${runtime.message}`);

        if (followers.has(deploymentId)) return;
        if (followers.size >= MAX_FOLLOWERS) return await say("[enerthya] Too many log viewers.");

        let skipped = 0;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let finished = false;
        const cleanup = () => {
          if (finished) return;
          finished = true;
          if (timer) clearTimeout(timer);
          followers.delete(deploymentId);
        };
        const stop = streamContainerLogs(
          runtime.client,
          row.containerId,
          (line) => {
            if (skipped === 0 && output.waiting() < MAX_WAITING_LINES) {
              void say(boundLogLine(line));
              return;
            }
            // Once behind, skip until everything kept has left, so the notice
            // stands exactly where the lines are missing.
            if (skipped === 0) {
              void output.settled().then(() => {
                void say(
                  `[enerthya] ${skipped} lines skipped: they came faster than they can be shown`,
                );
                skipped = 0;
              });
            }
            skipped += 1;
          },
          { onEnd: cleanup },
        );
        if (finished) return;
        timer = setTimeout(() => {
          stop();
          cleanup();
        }, MAX_FOLLOW_MS);
        timer.unref();
        followers.set(deploymentId, timer);
      } finally {
        starting.delete(deploymentId);
      }
    })();
  });
}
