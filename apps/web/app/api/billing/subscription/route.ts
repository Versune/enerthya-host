import { getDb, getSubscriptionByUser } from "@enerthya/db";
import { currentOrganization } from "@/lib/current-org";

export const dynamic = "force-dynamic";

export async function GET() {
  const context = await currentOrganization();
  if (!context?.session) return Response.json({ error: "Not signed in" }, { status: 401 });

  const subscription = await getSubscriptionByUser(getDb(), context.session.user.id);
  if (!subscription) return Response.json({ plan: null });

  return Response.json({
    plan: subscription.plan,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
  });
}
