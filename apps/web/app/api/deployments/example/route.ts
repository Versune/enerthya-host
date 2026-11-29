import { currentOrganization } from "@/lib/current-org";
import {
  ExampleUnavailableError,
  readExampleDeployment,
  startExampleDeployment,
} from "@/lib/example-deployment";
import { requireAdmin } from "@/lib/require-admin";

function hasSameOrganization(request: Request, organizationId: string) {
  return new URL(request.url).searchParams.get("organization") === organizationId;
}

export async function GET(request: Request) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!hasSameOrganization(request, context.organization.id)) {
    return Response.json(
      { error: "The active organization changed. Reload the overview." },
      { status: 409 },
    );
  }
  return Response.json(
    { deployment: await readExampleDeployment(context.organization.id) },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}

export async function POST(request: Request) {
  const gate = await requireAdmin("deploy the example app");
  if (!gate.ok) return gate.response;
  const { organization } = gate.context;
  if (!hasSameOrganization(request, organization.id)) {
    return Response.json(
      { error: "The active organization changed. Reload the overview." },
      { status: 409 },
    );
  }
  const body: unknown = await request.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    !("previousId" in body) ||
    (body.previousId !== null && typeof body.previousId !== "string")
  )
    return Response.json({ error: "Invalid example deployment request." }, { status: 400 });

  try {
    const deployment = await startExampleDeployment(organization.id, body.previousId);
    return Response.json({ deployment }, { status: deployment.status === "queued" ? 202 : 200 });
  } catch (error) {
    if (error instanceof ExampleUnavailableError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    throw error;
  }
}
