import { z } from "zod";
import { getOrCreateCustomer } from "@/lib/billing";
import { currentOrganization } from "@/lib/current-org";
import { checkoutSessionParams, stripe } from "@/lib/stripe";

export const dynamic = "force-dynamic";

const body = z.object({ plan: z.enum(["starter", "pro"]) });

export async function POST(request: Request) {
  const context = await currentOrganization();
  if (!context?.session) return Response.json({ error: "Not signed in" }, { status: 401 });

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Choose a plan" }, { status: 400 });

  const origin = new URL(request.url).origin;
  try {
    const customerId = await getOrCreateCustomer(
      context.session.user.id,
      context.session.user.email,
    );
    const session = await stripe().checkout.sessions.create({
      ...checkoutSessionParams({
        userId: context.session.user.id,
        email: context.session.user.email,
        plan: parsed.data.plan,
        origin,
      }),
      customer: customerId,
    });
    return Response.json({ url: session.url });
  } catch {
    return Response.json({ error: "The checkout could not be started" }, { status: 502 });
  }
}
