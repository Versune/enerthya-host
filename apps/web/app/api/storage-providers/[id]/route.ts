import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { removeStorageProvider } from "@/lib/storage-providers";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot remove storage providers" }, { status: 403 });
  }

  const { id } = await params;
  const removed = await removeStorageProvider(context.organization.id, id);
  if (!removed) return Response.json({ error: "Storage provider not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
