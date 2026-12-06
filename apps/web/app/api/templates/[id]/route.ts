import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { QuotaExceededError } from "@/lib/quota";
import {
  createApplicationFromTemplate,
  TemplateNotFoundError,
  TemplateVariableError,
} from "@/lib/templates";
import { firstIssue } from "@/lib/validation/auth";
import { templateApplicationSchema } from "@/lib/validation/template";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot create applications" }, { status: 403 });
  }

  const parsed = templateApplicationSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: firstIssue(parsed.error) }, { status: 400 });
  }

  const { id } = await params;
  try {
    const result = await createApplicationFromTemplate(context.organization.id, id, parsed.data);
    return Response.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof TemplateNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof TemplateVariableError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof QuotaExceededError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "The application could not be stored" },
      { status: 503 },
    );
  }
}
