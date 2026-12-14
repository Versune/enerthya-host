import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";
import { ServerRefusal, setServesDomains } from "@/lib/servers";

export const dynamic = "force-dynamic";

const schema = z.object({ enabled: z.boolean() });

/** Gives a server's ports 80 and 443 to the proxy, or takes them back. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin("choose which servers serve domains");
  if (!gate.ok) return gate.response;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid input" }, { status: 400 });

  const { id } = await params;
  try {
    const server = await setServesDomains(gate.context.organization.id, id, parsed.data.enabled);
    if (!server) return Response.json({ error: "Server not found" }, { status: 404 });
    return Response.json({ server });
  } catch (error) {
    if (error instanceof ServerRefusal) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
