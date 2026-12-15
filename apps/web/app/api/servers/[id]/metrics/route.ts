import { findServer, getDb, selectServerMetrics } from "@enerthya/db";
import { currentOrganization } from "@/lib/current-org";
import { answerMetricHistory } from "@/lib/metric-history";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What the worker read of one remote server over SSH, up to seven days back. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const db = getDb();
  if (!(await findServer(db, context.organization.id, id))) {
    return Response.json({ error: "Server not found" }, { status: 404 });
  }
  return answerMetricHistory(request, (window) => selectServerMetrics(db, id, window));
}
