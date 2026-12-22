import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const handleEvent = vi.fn(async () => undefined);

vi.mock("server-only", () => ({}));

vi.mock("../../lib/billing", () => ({
  handleEvent: (event: unknown) => handleEvent(event),
}));

import { POST } from "../../app/api/billing/webhook/route";

const SECRET = "whsec_test_secret";

function signedPayload(payload: string, secret = SECRET): string {
  return createHmac("sha256", secret)
    .update(`${Math.floor(Date.now() / 1000)}.${payload}`)
    .digest("hex");
}

afterEach(() => {
  vi.unstubAllEnvs();
  handleEvent.mockClear();
});

describe("billing webhook", () => {
  it("rejects a request without a signature", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
    const response = await POST(
      new Request("http://localhost/api/billing/webhook", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(400);
  });

  it("rejects a request with an invalid signature", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
    const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const response = await POST(
      new Request("http://localhost/api/billing/webhook", {
        method: "POST",
        headers: { "stripe-signature": `t=${Math.floor(Date.now() / 1000)},v0=${signedPayload(payload)}` },
        body: payload,
      }),
    );
    expect(response.status).toBe(400);
    expect(handleEvent).not.toHaveBeenCalled();
  });

  it("rejects when the webhook secret is not configured", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const response = await POST(
      new Request("http://localhost/api/billing/webhook", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(503);
  });
});
