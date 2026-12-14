import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { changeChannelEvents, removeChannel } from "@/lib/notifications";
import { requireAdmin } from "@/lib/require-admin";
import { channelEventsSchema } from "@/lib/validation/notification";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot remove channels" }, { status: 403 });
  }

  const { id } = await params;
  const removed = await removeChannel(context.organization.id, id);
  if (!removed) return Response.json({ error: "Channel not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin("change channels");
  if (!gate.ok) return gate.response;

  const parsed = channelEventsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Check the values and try again." },
      { status: 400 },
    );
  }

  const { id } = await params;
  const changed = await changeChannelEvents(gate.context.organization.id, id, parsed.data.events);
  if (!changed) return Response.json({ error: "Channel not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
