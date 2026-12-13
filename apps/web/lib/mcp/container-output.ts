import { randomUUID } from "node:crypto";
import type { LogTail } from "@enerthya/core/log-tail";
import {
  OUTPUT_REPLY_CHANNEL,
  OUTPUT_REQUEST_CHANNEL,
  type OutputReply,
  type OutputRequest,
} from "@enerthya/core/output-request";
import { getDb, listenToChannel, notifyChannel } from "@enerthya/db";
import { acquireListenerSlot } from "@/lib/listener-cap";
import { ReadRefusedError } from "./errors";

const ANSWER_TIMEOUT_MS = 10_000;

/** Asks the worker for the last lines a deployment's container wrote. */
export async function readContainerTail(deploymentId: string, lines: number): Promise<LogTail> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const release = acquireListenerSlot();
  if (!release) throw new ReadRefusedError("Too many logs are being read. Try again shortly.");

  const request: OutputRequest = { id: randomUUID(), deploymentId, lines };
  const answer = Promise.withResolvers<LogTail>();
  // Nobody waits for it when the request itself fails first.
  answer.promise.catch(() => undefined);
  let text = "";
  const listener = listenToChannel(url, OUTPUT_REPLY_CHANNEL, (payload) => {
    let reply: OutputReply;
    try {
      reply = JSON.parse(payload) as OutputReply;
    } catch {
      return;
    }
    if (reply.id !== request.id) return;
    text += reply.text ?? "";
    if (reply.error) answer.reject(new ReadRefusedError(reply.error));
    if (reply.done) answer.resolve({ text, omitted: reply.omitted ?? 0 });
  });
  const timer = setTimeout(
    () => answer.reject(new ReadRefusedError("The worker did not answer. It may be restarting.")),
    ANSWER_TIMEOUT_MS,
  );

  try {
    await listener.ready;
    await notifyChannel(getDb(), OUTPUT_REQUEST_CHANNEL, JSON.stringify(request));
    return await answer.promise;
  } finally {
    clearTimeout(timer);
    await listener.close();
    release();
  }
}
