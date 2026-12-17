import { handleWebhookRequest } from "@/lib/webhook-endpoint";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Bitbucket Cloud push webhook, signed with HMAC-SHA256 in X-Hub-Signature. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleWebhookRequest(request, id, "bitbucket");
}
