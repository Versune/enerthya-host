import { NOTIFICATION_EVENTS } from "@enerthya/core/notification-events";
import { z } from "zod";

const name = z.string().trim().min(2, "Use at least 2 characters.").max(60);

/**
 * Notifications are delivered by the worker from inside the host network, so a
 * webhook URL is an SSRF sink by construction. Only public https endpoints are
 * accepted: loopback, link-local metadata and RFC1918 literals are refused.
 * Hostnames are checked literally; DNS rebinding stays the worker's boundary.
 */
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPublicIpv4(value: string): boolean {
  const match = IPV4.exec(value);
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map(Number) as [number, number, number, number];
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

/** WHATWG normalises IPv4-mapped IPv6 to ::ffff:hhhh:hhhh (or ::hhhh:hhhh). */
function embeddedIpv4(value: string): string | null {
  const mapped = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(value);
  if (!mapped) return null;
  const hi = Number.parseInt(mapped[1] as string, 16);
  const lo = Number.parseInt(mapped[2] as string, 16);
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join(".");
}

function isPublicIpv6(value: string): boolean {
  const mapped = embeddedIpv4(value);
  if (mapped) return isPublicIpv4(mapped);
  if (value === "::" || value === "::1") return false;
  if (/^(fe80|fc|fd|fec0)/i.test(value)) return false;
  return /^[23]/.test(value); // global unicast 2000::/3
}

/** Public https destinations only; IPv4-mapped IPv6 is decoded first. */
export function isPublicWebhookUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return false;
  }
  const literal = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (IPV4.test(literal)) return isPublicIpv4(literal);
  if (literal.includes(":")) return isPublicIpv6(literal);
  return true;
}

/** Without a choice a channel hears about every failure. */
const events = z
  .array(z.enum(NOTIFICATION_EVENTS))
  .min(1, "Choose at least one event.")
  .transform((chosen) => NOTIFICATION_EVENTS.filter((event) => chosen.includes(event)))
  .default([...NOTIFICATION_EVENTS]);

/**
 * Discord and webhooks are a URL; email is a recipient. The discriminated union
 * keeps the API and the form on the same rule.
 */
export const notificationSchema = z.discriminatedUnion("type", [
  z.object({
    name,
    type: z.enum(["discord", "webhook"]),
    url: z
      .url({ error: "Enter the full webhook URL." })
      .refine(
        isPublicWebhookUrl,
        "Use a public https:// endpoint; loopback and private addresses are refused.",
      ),
    events,
  }),
  z.object({
    name,
    type: z.literal("email"),
    to: z.email({ error: "Enter the address that should receive the notices." }),
    events,
  }),
]);

/** What an existing channel hears about; a list, because nothing was asked is not "everything". */
export const channelEventsSchema = z.object({ events: events.unwrap() });

export type NotificationInput = z.infer<typeof notificationSchema>;
