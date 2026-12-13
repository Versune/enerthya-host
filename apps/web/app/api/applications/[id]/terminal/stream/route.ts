import { applicationInOrganization, getDb, listenToChannel } from "@enerthya/db";
import { acquireListenerSlot } from "@/lib/listener-cap";
import { requireAdmin } from "@/lib/require-admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Payload = { sessionId: string; applicationId?: string; data?: string; error?: string };

/**
 * The shell's output, as server-sent events. The worker writes to
 * terminal_output; this stream forwards only the frames of one session.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin("read a terminal");
  if (!gate.ok) return gate.response;
  const { context } = gate;

  const sessionId = new URL(request.url).searchParams.get("session");
  if (!sessionId) return Response.json({ error: "session is required" }, { status: 400 });

  const { id } = await params;
  const db = getDb();
  if (!(await applicationInOrganization(db, context.organization.id, id))) {
    return Response.json({ error: "Application not found" }, { status: 404 });
  }

  const url = process.env.DATABASE_URL;
  if (!url) return Response.json({ error: "DATABASE_URL is not set" }, { status: 503 });

  const release = acquireListenerSlot();
  if (!release) {
    return Response.json({ error: "Too many open streams." }, { status: 503 });
  }

  const encoder = new TextEncoder();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let listener: ReturnType<typeof listenToChannel> | null = null;
  let controllerRef: { close: () => void } | null = null;

  // Every way out ends here, so the slot always comes back: the tab that closes
  // before the connection is ready, and the connection that never is.
  const close = async () => {
    if (closed) return;
    closed = true;
    if (heartbeat !== null) clearInterval(heartbeat);
    release();
    await listener?.close();
    try {
      controllerRef?.close();
    } catch {
      // The client went away first.
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controllerRef = controller;
      const send = (event: string, data: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          void close();
        }
      };

      request.signal.addEventListener("abort", () => void close());
      if (request.signal.aborted) {
        await close();
        return;
      }

      listener = listenToChannel(url, "terminal_output", (payload) => {
        try {
          const parsed = JSON.parse(payload) as Payload;
          // A session belongs to one application: a panel user who learns an
          // id from another application gets nothing from this stream.
          if (parsed.sessionId !== sessionId || parsed.applicationId !== id) return;
          if (parsed.error) send("failure", parsed.error);
          else if (parsed.data) send("data", parsed.data);
        } catch {
          // A malformed frame is dropped, not forwarded.
        }
      });
      try {
        await listener.ready;
      } catch {
        await close();
        return;
      }
      if (!closed) heartbeat = setInterval(() => send("ping", ""), 15_000);
    },
    cancel() {
      void close();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}
