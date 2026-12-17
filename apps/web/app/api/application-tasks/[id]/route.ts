import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { removeApplicationTask, setApplicationTaskEnabled } from "@/lib/tasks";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot change tasks" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { enabled?: unknown };
  if (typeof body.enabled !== "boolean") {
    return Response.json({ error: "Send enabled: true or false." }, { status: 400 });
  }

  const { id } = await params;
  const changed = await setApplicationTaskEnabled(context.organization.id, id, body.enabled);
  if (!changed) return Response.json({ error: "Task not found" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot remove tasks" }, { status: 403 });
  }

  const { id } = await params;
  const removed = await removeApplicationTask(context.organization.id, id);
  if (!removed) return Response.json({ error: "Task not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
