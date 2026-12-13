import { type Database, notifyChannel } from "@enerthya/db";
import { logger } from "./log";

export type OrderedNotifier = {
  /** Resolves when the message has left, or was refused. Never rejects. */
  send: (message: Record<string, unknown>) => Promise<void>;
  /** Resolves when everything given so far has left. */
  settled: () => Promise<void>;
  /** How many messages have not left yet. */
  waiting: () => number;
};

/**
 * Sends one message at a time, in the order they were given. The pool holds
 * several connections, so messages sent side by side arrive in any order; and
 * one that Postgres refuses must not end the process that runs the deployments.
 */
export function createOrderedNotifier(db: Database, channel: string): OrderedNotifier {
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;

  return {
    send(message) {
      waiting += 1;
      last = last
        .then(() => notifyChannel(db, channel, JSON.stringify(message)))
        .catch((error: Error) => logger.warn({ channel, err: error.message }, "message not sent"))
        .finally(() => {
          waiting -= 1;
        });
      return last;
    },
    settled: () => last,
    waiting: () => waiting,
  };
}
