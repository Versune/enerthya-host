import { getDb, getStripeCustomerByUser } from "@enerthya/db";
import { billingPortalSession } from "@/lib/billing";
import { currentOrganization } from "@/lib/current-org";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const context = await currentOrganization();
  if (!context?.session) return Response.json({ error: "Not signed in" }, { status: 401 });

  const customer = await getStripeCustomerByUser(getDb(), context.session.user.id);
  if (!customer) return Response.json({ error: "No subscription yet" }, { status: 409 });

  const origin = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  const url = await billingPortalSession(customer.stripeCustomerId, origin);
  return Response.json({ url });
}
