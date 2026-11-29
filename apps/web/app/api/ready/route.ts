import { checkQueueReady } from "@enerthya/core/queue-readiness";
import { checkDatabaseReady } from "@enerthya/db";

export const dynamic = "force-dynamic";

// Concurrent probes share one round trip to each dependency.
let checking: Promise<[boolean, boolean]> | undefined;

export async function GET() {
  checking ??= Promise.all([
    checkDatabaseReady(process.env.DATABASE_URL),
    checkQueueReady(process.env.REDIS_URL),
  ]).finally(() => {
    checking = undefined;
  });

  const [database, queue] = await checking;
  const ready = database && queue;
  return Response.json(
    { status: ready ? "ready" : "unavailable" },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
