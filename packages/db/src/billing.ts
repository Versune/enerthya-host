import { and, eq } from "drizzle-orm";
import type { Database } from "./client";
import { stripeCustomers, subscriptions } from "./schema/billing";

export type StripeCustomerRow = typeof stripeCustomers.$inferSelect;
export type SubscriptionRow = typeof subscriptions.$inferSelect;

export async function getStripeCustomerByUser(
  db: Database,
  userId: string,
): Promise<StripeCustomerRow | undefined> {
  const [row] = await db
    .select()
    .from(stripeCustomers)
    .where(eq(stripeCustomers.userId, userId))
    .limit(1);
  return row;
}

export async function putStripeCustomer(
  db: Database,
  userId: string,
  stripeCustomerId: string,
): Promise<void> {
  await db
    .insert(stripeCustomers)
    .values({ id: crypto.randomUUID(), userId, stripeCustomerId })
    .onConflictDoUpdate({ target: stripeCustomers.userId, set: { stripeCustomerId } });
}

export async function getSubscriptionByUser(
  db: Database,
  userId: string,
): Promise<SubscriptionRow | undefined> {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);
  return row;
}

export type SubscriptionInput = {
  userId: string;
  stripeSubscriptionId: string;
  plan: string;
  status: string;
  priceId: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
};

export async function putSubscription(db: Database, input: SubscriptionInput): Promise<void> {
  await db
    .insert(subscriptions)
    .values({
      id: crypto.randomUUID(),
      ...input,
      createdAt: new Date(),
    })
    .onConflictDoUpdate({
      target: subscriptions.userId,
      set: {
        stripeSubscriptionId: input.stripeSubscriptionId,
        plan: input.plan,
        status: input.status,
        priceId: input.priceId,
        currentPeriodStart: input.currentPeriodStart,
        currentPeriodEnd: input.currentPeriodEnd,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        updatedAt: new Date(),
      },
    });
}

export async function markSubscriptionCanceled(
  db: Database,
  stripeSubscriptionId: string,
): Promise<void> {
  await db
    .update(subscriptions)
    .set({ status: "canceled", updatedAt: new Date() })
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId));
}
