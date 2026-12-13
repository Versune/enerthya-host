import { createAccessKey } from "@/lib/access-keys";
import { QuotaExceededError } from "@/lib/quota";
import { requireAdmin } from "@/lib/require-admin";
import { accessKeySchema } from "@/lib/validation/access-key";
import { firstIssue } from "@/lib/validation/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const gate = await requireAdmin("create access keys");
  if (!gate.ok) return gate.response;
  const { organization, session } = gate.context;
  if (!session) return Response.json({ error: "Not signed in" }, { status: 401 });

  const parsed = accessKeySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: firstIssue(parsed.error) }, { status: 400 });

  try {
    const key = await createAccessKey(
      { organizationId: organization.id, userId: session.user.id },
      parsed.data,
    );
    if (!key) return Response.json({ error: "Not a member anymore" }, { status: 403 });
    return Response.json({ key }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
