import { removeAccessKey } from "@/lib/access-keys";
import { requireAdmin } from "@/lib/require-admin";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin("remove access keys");
  if (!gate.ok) return gate.response;

  const { id } = await params;
  const removed = await removeAccessKey(gate.context.organization.id, id);
  if (!removed) return Response.json({ error: "Access key not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
