import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { QueueUnavailableError } from "@/lib/databases";
import { requestApplicationTaskRun } from "@/lib/tasks";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot run tasks" }, { status: 403 });
  }

  const { id } = await params;
  try {
    await requestApplicationTaskRun(context.organization.id, id);
    return Response.json({ id, status: "queued" }, { status: 202 });
  } catch (error) {
    if (error instanceof QueueUnavailableError) {
      return Response.json(
        { error: `The queue is unreachable. ${error.message}` },
        { status: 503 },
      );
    }
    if (error instanceof Error && error.message === "Task not found") {
      return Response.json({ error: "Task not found" }, { status: 404 });
    }
    if (error instanceof Error && error.message === "Enable the task before running it") {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
