import { describe, expect, it } from "vitest";
import { isPublicWebhookUrl, notificationSchema } from "../lib/validation/notification";

describe("isPublicWebhookUrl", () => {
  it("accepts public https endpoints", () => {
    expect(isPublicWebhookUrl("https://example.com/hook")).toBe(true);
    expect(isPublicWebhookUrl("https://8.8.8.8/hook")).toBe(true);
    expect(isPublicWebhookUrl("https://[2606:4700:4700::1111]/hook")).toBe(true);
  });

  it("rejects dotted-decimal and plain loopback forms", () => {
    expect(isPublicWebhookUrl("https://127.0.0.1/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://10.0.0.1/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://169.254.169.254/latest")).toBe(false);
    expect(isPublicWebhookUrl("https://localhost/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://localhost./hook")).toBe(false);
    expect(isPublicWebhookUrl("https://[::1]/hook")).toBe(false);
  });

  it("rejects IPv4-mapped and unspecified IPv6 forms", () => {
    expect(isPublicWebhookUrl("https://[::ffff:127.0.0.1]/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://[::ffff:169.254.169.254]/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://[::ffff:10.0.0.1]/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://[0:0:0:0:0:ffff:7f00:1]/hook")).toBe(false);
    expect(isPublicWebhookUrl("https://[::]/hook")).toBe(false);
  });

  it("rejects non-https and unparseable values", () => {
    expect(isPublicWebhookUrl("http://example.com/hook")).toBe(false);
    expect(isPublicWebhookUrl("not a url")).toBe(false);
  });
});

describe("notificationSchema", () => {
  const channel = { name: "ops", type: "discord", url: "https://example.com/hook" };

  it("asks for every event unless it is told which", () => {
    expect(notificationSchema.parse(channel).events).toEqual([
      "deployment.failed",
      "application.failed",
      "memory.high",
      "disk.high",
      "backup.failed",
      "domain.failed",
    ]);
  });

  it("stores each chosen event once, and refuses none and unknown ones", () => {
    const events = (chosen: string[]) =>
      notificationSchema.safeParse({ ...channel, events: chosen });
    expect(events(["domain.failed", "backup.failed", "domain.failed"]).data?.events).toEqual([
      "backup.failed",
      "domain.failed",
    ]);
    expect(events([]).success).toBe(false);
    expect(events(["server.failed"]).success).toBe(false);
  });
});
