import { roleAtLeast } from "@enerthya/core/roles";
import { deleteApplication } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { QueueUnavailableError } from "@/lib/databases";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot delete applications" }, { status: 403 });
  }

  const { id } = await params;
  try {
    const queued = await deleteApplication(context.organization.id, id);
    if (!queued) return Response.json({ error: "Application not found" }, { status: 404 });
    // The worker stops the containers and republishes the proxy before it
    // deletes the row, so the request is accepted, not completed.
    return Response.json({ queued: true }, { status: 202 });
  } catch (error) {
    if (error instanceof QueueUnavailableError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    throw error;
  }
}
