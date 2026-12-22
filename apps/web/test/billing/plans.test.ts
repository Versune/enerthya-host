import { beforeEach, describe, expect, it } from "vitest";
import { checkoutSessionParams, plans, priceToPlan, subscriptionState } from "../../lib/plans";

const ORIGIN = "https://panel.example.com";

describe("billing plans", () => {
  beforeEach(() => {
    process.env.STRIPE_STARTER_PRICE_ID = "price_starter";
    process.env.STRIPE_PRO_PRICE_ID = "price_pro";
  });

  it("lists the two monthly plans with their prices", () => {
    expect(plans().map((plan) => [plan.id, plan.priceBrl])).toEqual([
      ["starter", 49],
      ["pro", 149],
    ]);
  });

  it("builds a subscription checkout bound to the user and plan", () => {
    const params = checkoutSessionParams({
      userId: "user-1",
      email: "dev@example.com",
      plan: "pro",
      origin: ORIGIN,
    });

    expect(params.mode).toBe("subscription");
    expect(params.line_items).toEqual([{ price: "price_pro", quantity: 1 }]);
    expect(params.metadata).toEqual({ userId: "user-1", plan: "pro" });
    expect(params.subscription_data.metadata).toEqual({ userId: "user-1", plan: "pro" });
    expect(params.success_url).toBe(`${ORIGIN}/billing?session_id={CHECKOUT_SESSION_ID}`);
    expect(params.cancel_url).toBe(`${ORIGIN}/billing?canceled=1`);
  });

  it("maps a price back to its plan", () => {
    expect(priceToPlan("price_starter")).toBe("starter");
    expect(priceToPlan("price_pro")).toBe("pro");
    expect(priceToPlan("price_unknown")).toBeNull();
  });

  it("reads the period end from the subscription item", () => {
    const state = subscriptionState(
      [{ price: { id: "price_pro" }, current_period_end: 1_800_000_000 }],
      { status: "active", cancel_at_period_end: false },
    );

    expect(state).toEqual({
      plan: "pro",
      status: "active",
      currentPeriodEnd: new Date(1_800_000_000 * 1000).toISOString(),
      cancelAtPeriodEnd: false,
    });
  });

  it("returns no plan for an unknown price", () => {
    expect(
      subscriptionState([{ price: { id: "price_other" } }], {
        status: "active",
        cancel_at_period_end: false,
      }).plan,
    ).toBeNull();
  });
});
