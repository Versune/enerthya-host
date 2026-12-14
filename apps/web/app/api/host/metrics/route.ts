import { getDb, selectHostMetrics } from "@enerthya/db";
import { currentOrganization } from "@/lib/current-org";
import { answerMetricHistory } from "@/lib/metric-history";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What the worker measured of its own machine, up to seven days back. */
export async function GET(request: Request) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  return answerMetricHistory(request, (window) => selectHostMetrics(getDb(), window));
}
