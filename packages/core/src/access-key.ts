import { createHash, randomBytes } from "node:crypto";

/** Recognisable on sight, and to the scanners that look for leaked keys. */
const PREFIX = "enerthya_";
const KEY = /^enerthya_[A-Za-z0-9_-]{43}$/;

export type NewAccessKey = {
  /** Shown once, to the person who created it, and never stored. */
  key: string;
  hash: string;
  /** Enough to tell two keys apart in a list, useless to sign in with. */
  hint: string;
};

/**
 * The key is 256 random bits, so a plain SHA-256 is enough to store it: there
 * is nothing to guess, and a lookup by hash needs no comparison of its own.
 */
export function hashAccessKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function generateAccessKey(): NewAccessKey {
  const key = `${PREFIX}${randomBytes(32).toString("base64url")}`;
  return { key, hash: hashAccessKey(key), hint: key.slice(-4) };
}

/** Anything else is refused before it costs a query. */
export function isAccessKey(value: string): boolean {
  return KEY.test(value);
}
