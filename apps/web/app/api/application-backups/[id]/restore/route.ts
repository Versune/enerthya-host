import { roleAtLeast } from "@enerthya/core/roles";
import { requestApplicationRestore } from "@/lib/application-backups";
import { currentOrganization } from "@/lib/current-org";
import { QueueUnavailableError } from "@/lib/databases";

export const dynamic = "force-dynamic";

/** Queues a restore of one data backup over the application's data folders. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot restore backups" }, { status: 403 });
  }

  const { id } = await params;
  try {
    await requestApplicationRestore(context.organization.id, id);
    return Response.json({ id, restoreState: "queued" }, { status: 202 });
  } catch (error) {
    if (error instanceof QueueUnavailableError) {
      return Response.json(
        { error: `The queue is unreachable. ${error.message}` },
        { status: 503 },
      );
    }
    if (error instanceof Error && error.message === "Backup not found") {
      return Response.json({ error: "Backup not found" }, { status: 404 });
    }
    if (error instanceof Error && error.message === "Only a finished backup can be restored") {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
