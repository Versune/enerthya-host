import { handleWebhookRequest } from "@/lib/webhook-endpoint";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GitHub push webhook, signed with the application's own secret. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleWebhookRequest(request, id, "github");
}
