import { roleAtLeast } from "@enerthya/core/roles";
import { requestApplicationBackupDrill } from "@/lib/application-backups";
import { currentOrganization } from "@/lib/current-org";
import { QueueUnavailableError } from "@/lib/databases";

export const dynamic = "force-dynamic";

/** Queues a non-destructive drill of one finished data backup. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot drill backups" }, { status: 403 });
  }

  const { id } = await params;
  try {
    await requestApplicationBackupDrill(context.organization.id, id);
    return Response.json({ id, drillState: "queued" }, { status: 202 });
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
    if (
      error instanceof Error &&
      (error.message === "Only a finished backup can be drilled" ||
        error.message === "Only a finished backup with a stored archive can be drilled")
    ) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
