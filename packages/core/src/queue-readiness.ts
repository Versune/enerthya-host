import Redis from "ioredis";
import { redisConnection } from "./queue";

/** Probe Redis with the same connection settings the deployment queue uses. */
export async function checkQueueReady(url: string | undefined): Promise<boolean> {
  if (!url) return false;
  try {
    const client = new Redis({
      ...redisConnection(url),
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 2_000,
      commandTimeout: 1_500,
      retryStrategy: () => null,
    });
    try {
      await client.connect();
      return (await client.ping()) === "PONG";
    } finally {
      client.disconnect();
    }
  } catch {
    return false;
  }
}
