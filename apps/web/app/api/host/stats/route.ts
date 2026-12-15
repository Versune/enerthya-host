import { randomUUID } from "node:crypto";
import { findServer, getDb, listenToChannel, notifyChannel } from "@enerthya/db";
import { z } from "zod";
import { currentOrganization } from "@/lib/current-org";
import { acquireListenerSlot } from "@/lib/listener-cap";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * One reading of the machine that runs the worker, or of `?server=<id>` when
 * it is one of this organization's servers. The request and the answer travel
 * over Postgres channels, like every other runtime read.
 */
export async function GET(request: Request) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });

  const serverId = new URL(request.url).searchParams.get("server");
  if (serverId !== null) {
    const parsed = z.string().min(1).max(64).safeParse(serverId);
    const server = parsed.success
      ? await findServer(getDb(), context.organization.id, parsed.data)
      : null;
    if (!server) return Response.json({ error: "Server not found" }, { status: 404 });
  }

  const url = process.env.DATABASE_URL;
  if (!url) return Response.json({ error: "DATABASE_URL is not set" }, { status: 503 });
  const release = acquireListenerSlot();
  if (!release) {
    return Response.json({ error: "Too many open streams." }, { status: 503 });
  }

  const db = getDb();
  const requestId = randomUUID();

  const sample = await new Promise<Record<string, unknown> | null>((resolve) => {
    const listener = listenToChannel(url, "host_stats", (payload) => {
      try {
        const message = JSON.parse(payload) as { id?: string };
        if (message.id === requestId) void listener.close().then(() => resolve(message));
      } catch {
        // Not one of our messages.
      }
    });

    void listener.ready.then(() =>
      notifyChannel(
        db,
        "host_stats_request",
        serverId ? JSON.stringify({ id: requestId, serverId }) : requestId,
      ),
    );
    // A remote server answers over SSH after a one-second CPU sample.
    setTimeout(
      () => {
        void listener.close().then(() => resolve(null));
      },
      serverId ? 10_000 : 5_000,
    );
  });

  release();
  if (!sample) return Response.json({ error: "The worker did not answer." }, { status: 504 });
  if (typeof sample.error === "string")
    return Response.json({ error: sample.error }, { status: 503 });
  return Response.json(sample);
}
