import "server-only";
import {
  getDb,
  getStripeCustomerByUser,
  markSubscriptionCanceled,
  putStripeCustomer,
  putSubscription,
} from "@enerthya/db";
import type Stripe from "stripe";
import { stripe, subscriptionState } from "./stripe";

export async function getOrCreateCustomer(userId: string, email: string): Promise<string> {
  const db = getDb();
  const existing = await getStripeCustomerByUser(db, userId);
  if (existing) return existing.stripeCustomerId;

  const customer = await stripe().customers.create({ email, metadata: { userId } });
  await putStripeCustomer(db, userId, customer.id);
  return customer.id;
}

export async function syncSubscription(stripeSubscriptionId: string): Promise<void> {
  const db = getDb();
  const subscription = await stripe().subscriptions.retrieve(stripeSubscriptionId);
  const userId = subscription.metadata.userId;
  if (!userId) return;

  const state = subscriptionState(
    subscription.items.data.map((item) => ({
      price: item.price,
      current_period_end: item.current_period_end,
    })),
    subscription,
  );
  const plan = state.plan;
  if (!plan) return;

  if (subscription.status === "canceled") {
    await markSubscriptionCanceled(db, stripeSubscriptionId);
    return;
  }

  const item = subscription.items.data[0];
  await putSubscription(db, {
    userId,
    stripeSubscriptionId,
    plan,
    status: subscription.status,
    priceId: item?.price.id ?? "",
    currentPeriodStart: new Date(((item?.current_period_start ?? 0) || 0) * 1000),
    currentPeriodEnd: new Date(((item?.current_period_end ?? 0) || 0) * 1000),
    cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
  });
}

import { handleBillingEvent } from "./billing-events";

export function handleEvent(event: Stripe.Event): Promise<void> {
  return handleBillingEvent(event, {
    sync: syncSubscription,
    cancel: (id) => markSubscriptionCanceled(getDb(), id),
  });
}

export async function billingPortalSession(customerId: string, origin: string): Promise<string> {
  const session = await stripe().billingPortal.sessions.create({
    customer: customerId,
    return_url: `${origin}/billing`,
  });
  return session.url;
}
