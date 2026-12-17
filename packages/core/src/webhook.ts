import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * GitHub signs the raw request body with HMAC-SHA256 and sends
 * `sha256=<hex>` in X-Hub-Signature-256. Comparing in constant time keeps the
 * check from leaking how much of a forged signature was right.
 */
export function verifyGithubSignature(
  secret: string,
  payload: string,
  header: string | null,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(payload, "utf8").digest();
  const received = Buffer.from(header.slice("sha256=".length), "hex");
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}

/**
 * GitLab sends the webhook secret itself in X-Gitlab-Token. Comparing in
 * constant time keeps the check from leaking how much of a token was right.
 */
export function verifyGitlabToken(secret: string, header: string | null): boolean {
  if (!header) return false;
  const expected = Buffer.from(secret, "utf8");
  const received = Buffer.from(header, "utf8");
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}

/**
 * Gitea signs the raw body with HMAC-SHA256 and sends the bare hex digest in
 * X-Gitea-Signature (no `sha256=` prefix).
 */
export function verifyGiteaSignature(
  secret: string,
  payload: string,
  header: string | null,
): boolean {
  if (!header || !/^[0-9a-fA-F]{64}$/.test(header)) return false;
  const expected = createHmac("sha256", secret).update(payload, "utf8").digest();
  const received = Buffer.from(header, "hex");
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}
