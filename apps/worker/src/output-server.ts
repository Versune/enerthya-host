import { tailOfLog } from "@enerthya/core/log-tail";
import { splitForNotify } from "@enerthya/core/notify-size";
import {
  MAX_OUTPUT_CHARS,
  MAX_OUTPUT_LINES,
  OUTPUT_REPLY_CHANNEL,
  OUTPUT_REQUEST_CHANNEL,
  type OutputReply,
  type OutputRequest,
} from "@enerthya/core/output-request";
import { tailContainer } from "@enerthya/core/runtime";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  selectDeploymentContainer,
} from "@enerthya/db";
import { logger } from "./log";
import { createOrderedNotifier } from "./ordered-notifier";
import { connectContainerHost } from "./server-runtime";

const LINE_CHARS = 2000;

/**
 * Answers one request with the last lines a container wrote. The live view is
 * a stream that one follower shares among its viewers; this is a question with
 * one answer, so it works the same whoever else is watching.
 */
export function startOutputServer(databaseUrl: string): ChannelListener {
  const db = getDb();

  return listenToChannel(databaseUrl, OUTPUT_REQUEST_CHANNEL, (payload) => {
    void (async () => {
      const { id, deploymentId, lines } = JSON.parse(payload) as OutputRequest;
      const output = createOrderedNotifier(db, OUTPUT_REPLY_CHANNEL);
      const reply = (content: Omit<OutputReply, "id">) => output.send({ id, ...content });

      try {
        const row = await selectDeploymentContainer(db, deploymentId);
        if (!row?.containerId) return await reply({ error: "There is no container to read." });

        const wanted = Math.min(Math.max(1, Math.trunc(lines)), MAX_OUTPUT_LINES);
        const runtime = await connectContainerHost(row.containerId);
        const written = await tailContainer(runtime.client, row.containerId, {
          lines: wanted,
          lineChars: LINE_CHARS,
          timestamps: true,
        });
        const tail = tailOfLog(written.join("\n"), { lines: wanted, chars: MAX_OUTPUT_CHARS });
        for (const text of splitForNotify(tail.text)) await reply({ text });
        await reply({ done: true, omitted: tail.omitted });
      } catch (error) {
        await reply({
          error: error instanceof Error ? error.message : "The runtime refused the request.",
        });
      }
    })().catch((error: unknown) => logger.error({ err: error }, "output request failed"));
  });
}
