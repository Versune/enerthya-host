import { authorizeCliLogin } from "@/lib/cli-login";
import { requireAdmin } from "@/lib/require-admin";
import { firstIssue } from "@/lib/validation/auth";
import { cliLoginAuthorizeSchema } from "@/lib/validation/cli-login";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const gate = await requireAdmin("authorize the CLI");
  if (!gate.ok) return gate.response;
  const { organization, session } = gate.context;
  if (!session) return Response.json({ error: "Not signed in" }, { status: 401 });

  const parsed = cliLoginAuthorizeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: firstIssue(parsed.error) }, { status: 400 });

  const redirect = await authorizeCliLogin(
    { organizationId: organization.id, userId: session.user.id },
    parsed.data,
  );
  return Response.json({ redirect }, { headers: { "cache-control": "no-store" } });
}
