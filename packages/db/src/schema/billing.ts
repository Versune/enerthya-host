import { boolean, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { users } from "./auth";

const updatedAt = timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/**
 * Stripe side of the billing link. A user maps to one Stripe customer, and a
 * subscription row mirrors what Stripe says, so the panel never trusts the
 * browser for plan state.
 */
export const stripeCustomers = pgTable(
  "stripe_customer",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    stripeCustomerId: text("stripe_customer_id").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
);

export const subscriptions = pgTable(
  "subscription",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().unique(),
    stripeSubscriptionId: text("stripe_subscription_id").notNull().unique(),
    /** "starter" | "pro", from the price the customer paid for. */
    plan: text("plan").notNull(),
    status: text("status").notNull(),
    priceId: text("price_id").notNull(),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }).notNull(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }).notNull(),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt,
  },
  (table) => [uniqueIndex("subscription_stripe_id_idx").on(table.stripeSubscriptionId)],
);