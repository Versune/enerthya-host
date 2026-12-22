import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { handleBillingEvent } from "../../lib/billing-events";

function checkoutEvent(subscriptionId: string): Stripe.Event {
  return {
    id: "evt_1",
    type: "checkout.session.completed",
    created: 0,
    data: {
      object: {
        id: "cs_1",
        mode: "subscription",
        subscription: subscriptionId,
      },
    },
  } as unknown as Stripe.Event;
}

describe("billing webhook events", () => {
  it("syncs the subscription created by a completed checkout", async () => {
    const sync = vi.fn(async () => undefined);
    await handleBillingEvent(checkoutEvent("sub_1"), { sync, cancel: vi.fn() });

    expect(sync).toHaveBeenCalledWith("sub_1");
  });

  it("syncs subscription updates", async () => {
    const sync = vi.fn(async () => undefined);
    await handleBillingEvent(
      {
        id: "evt_2",
        type: "customer.subscription.updated",
        created: 0,
        data: { object: { id: "sub_2" } },
      } as unknown as Stripe.Event,
      { sync, cancel: vi.fn() },
    );

    expect(sync).toHaveBeenCalledWith("sub_2");
  });

  it("cancels a deleted subscription", async () => {
    const cancel = vi.fn(async () => undefined);
    await handleBillingEvent(
      {
        id: "evt_3",
        type: "customer.subscription.deleted",
        created: 0,
        data: { object: { id: "sub_3" } },
      } as unknown as Stripe.Event,
      { sync: vi.fn(), cancel },
    );

    expect(cancel).toHaveBeenCalledWith("sub_3");
  });

  it("ignores events it does not handle", async () => {
    const sync = vi.fn(async () => undefined);
    await handleBillingEvent(
      {
        id: "evt_4",
        type: "invoice.paid",
        created: 0,
        data: { object: {} },
      } as unknown as Stripe.Event,
      { sync, cancel: vi.fn() },
    );

    expect(sync).not.toHaveBeenCalled();
  });
});
