import "server-only";
import Stripe from "stripe";
import {
  type BillingState,
  checkoutSessionParams,
  type PlanId,
  plans,
  priceToPlan,
  subscriptionState,
} from "./plans";

export type { BillingState, PlanId };
export { checkoutSessionParams, plans, priceToPlan, subscriptionState };

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

let client: Stripe | null = null;

/** Lazy so `next build` does not need a key to render the page. */
export function stripe(): Stripe {
  if (!client) {
    client = new Stripe(required("STRIPE_SECRET_KEY"));
  }
  return client;
}
