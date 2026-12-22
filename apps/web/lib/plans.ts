export type PlanId = "starter" | "pro";

type Plan = {
  id: PlanId;
  label: string;
  priceBrl: number;
  priceEnv: string;
};

const PLAN_DEFS: Record<PlanId, Plan> = {
  starter: { id: "starter", label: "Starter", priceBrl: 49, priceEnv: "STRIPE_STARTER_PRICE_ID" },
  pro: { id: "pro", label: "Pro", priceBrl: 149, priceEnv: "STRIPE_PRO_PRICE_ID" },
};

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function plan(planId: PlanId): Plan & { priceId: string } {
  const def = PLAN_DEFS[planId];
  return { ...def, priceId: required(def.priceEnv) };
}

export function plans(): Array<Plan & { priceId: string }> {
  return (Object.keys(PLAN_DEFS) as PlanId[]).map(plan);
}

export function priceToPlan(priceId: string): PlanId | null {
  for (const id of Object.keys(PLAN_DEFS) as PlanId[]) {
    if (plan(id).priceId === priceId) return id;
  }
  return null;
}

export type CheckoutParams = {
  mode: "subscription";
  customer_email: string;
  line_items: Array<{ price: string; quantity: number }>;
  success_url: string;
  cancel_url: string;
  client_reference_id: string;
  metadata: { userId: string; plan: PlanId };
  subscription_data: { metadata: { userId: string; plan: PlanId } };
};

export function checkoutSessionParams(input: {
  userId: string;
  email: string;
  plan: PlanId;
  origin: string;
}): CheckoutParams {
  return {
    mode: "subscription",
    customer_email: input.email,
    line_items: [{ price: plan(input.plan).priceId, quantity: 1 }],
    success_url: `${input.origin}/billing?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${input.origin}/billing?canceled=1`,
    client_reference_id: input.userId,
    metadata: { userId: input.userId, plan: input.plan },
    subscription_data: { metadata: { userId: input.userId, plan: input.plan } },
  };
}

export type BillingState = {
  plan: PlanId | null;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
};

export function subscriptionState(
  items: Array<{ price: { id: string }; current_period_end?: number | null }>,
  subscription: { status: string; cancel_at_period_end: boolean },
): BillingState {
  const item = items[0];
  const periodEnd = item?.current_period_end;
  return {
    plan: item ? priceToPlan(item.price.id) : null,
    status: subscription.status,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
  };
}
