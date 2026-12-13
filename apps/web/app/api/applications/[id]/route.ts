import { roleAtLeast } from "@enerthya/core/roles";
import {
  ApplicationBusyError,
  deleteApplication,
  SettingsError,
  updateApplication,
} from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { QueueUnavailableError } from "@/lib/databases";
import { applicationSettingsSchema } from "@/lib/validation/application";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot change applications" }, { status: 403 });
  }

  const parsed = applicationSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Check the values and try again." },
      { status: 400 },
    );
  }

  const { id } = await params;
  try {
    const updated = await updateApplication(context.organization.id, id, parsed.data);
    if (!updated) return Response.json({ error: "Application not found" }, { status: 404 });
    return Response.json({ updated: true });
  } catch (error) {
    if (error instanceof SettingsError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ApplicationBusyError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot delete applications" }, { status: 403 });
  }

  const { id } = await params;
  try {
    // Data goes only when the request says so; anything else keeps it.
    const deleteData = new URL(request.url).searchParams.get("data") === "delete";
    const queued = await deleteApplication(context.organization.id, id, { deleteData });
    if (!queued) return Response.json({ error: "Application not found" }, { status: 404 });
    // The worker stops the containers and republishes the proxy before it
    // deletes the row, so the request is accepted, not completed.
    return Response.json({ queued: true }, { status: 202 });
  } catch (error) {
    if (error instanceof QueueUnavailableError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    throw error;
  }
}
