import { createHash, randomBytes } from "node:crypto";

/** 256 random bits, base64url, matching `isValidCliLoginState`. */
export function generateCliLoginState(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * The code is 256 random bits, so a plain SHA-256 is enough to store it: there
 * is nothing to guess, and a lookup by hash needs no comparison of its own.
 */
export function hashCliLoginCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function generateCliLoginCode(): { code: string; hash: string } {
  const code = randomBytes(32).toString("base64url");
  return { code, hash: hashCliLoginCode(code) };
}
