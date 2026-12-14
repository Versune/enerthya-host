import { requireAdmin } from "@/lib/require-admin";
import { deleteServer, ServerRefusal } from "@/lib/servers";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin("remove a server");
  if (!gate.ok) return gate.response;
  const { context } = gate;

  const { id } = await params;
  try {
    const deleted = await deleteServer(context.organization.id, id);
    if (!deleted) return Response.json({ error: "Server not found" }, { status: 404 });
  } catch (error) {
    if (error instanceof ServerRefusal) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }

  return new Response(null, { status: 204 });
}
