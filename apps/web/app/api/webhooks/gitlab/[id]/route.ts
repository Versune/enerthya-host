import { handleWebhookRequest } from "@/lib/webhook-endpoint";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GitLab push webhook; X-Gitlab-Token must equal the application's secret. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleWebhookRequest(request, id, "gitlab");
}
