import { roleAtLeast } from "@enerthya/core/roles";
import { getApplication } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { QueueUnavailableError } from "@/lib/databases";
import { requestImageScan, ScanUnavailableError } from "@/lib/image-scans";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot scan images" }, { status: 403 });
  }

  const { id } = await params;
  const application = await getApplication(context.organization.id, id);
  if (!application) return Response.json({ error: "Application not found" }, { status: 404 });

  try {
    const scanId = await requestImageScan(context.organization.id, id);
    return Response.json({ id: scanId, status: "queued" }, { status: 202 });
  } catch (error) {
    if (error instanceof ScanUnavailableError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof QueueUnavailableError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    throw error;
  }
}
