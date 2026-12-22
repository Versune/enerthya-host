import type Stripe from "stripe";

export type BillingEventDeps = {
  sync: (stripeSubscriptionId: string) => Promise<void>;
  cancel: (stripeSubscriptionId: string) => Promise<void>;
};

export async function handleBillingEvent(
  event: Stripe.Event,
  deps: BillingEventDeps,
): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode === "subscription" && session.subscription) {
        await deps.sync(
          typeof session.subscription === "string" ? session.subscription : session.subscription.id,
        );
      }
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      await deps.sync((event.data.object as Stripe.Subscription).id);
      return;
    }
    case "customer.subscription.deleted": {
      await deps.cancel((event.data.object as Stripe.Subscription).id);
      return;
    }
    default:
      return;
  }
}
