import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for every secret at rest: SSH keys, env vars, database
 * credentials, channel config. Format: v1.<iv>.<tag>.<ciphertext>, all
 * base64url. The key comes from ENCRYPTION_KEY (32 bytes, base64 or hex) and
 * never has a fallback.
 */

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const HEX_KEY = /^[0-9a-f]{64}$/i;
// Standard and URL-safe base64 alphabets, with padding only at the end. Buffer
// silently skips anything else, so characters must be rejected before decoding.
const BASE64_KEY = /^[A-Za-z0-9+/_-]+={0,2}$/;

function decodeKey(raw: string | undefined): Buffer {
  if (!raw) throw new Error("ENCRYPTION_KEY is not set");
  if (HEX_KEY.test(raw)) return Buffer.from(raw, "hex");
  if (!BASE64_KEY.test(raw)) {
    throw new Error("ENCRYPTION_KEY must be base64 (32 bytes) or 64 hex characters");
  }
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) {
    throw new Error("ENCRYPTION_KEY must decode to 32 bytes (base64 or 64 hex characters)");
  }
  return bytes;
}

function key(): Buffer {
  return decodeKey(process.env.ENCRYPTION_KEY);
}

/**
 * Fails fast at boot when ENCRYPTION_KEY is missing, contains characters that
 * are not base64/hex, or does not decode to exactly 32 bytes. Encryption and
 * decryption stay lazy; panels call this during startup.
 */
export function validateEncryptionKey(): void {
  decodeKey(process.env.ENCRYPTION_KEY);
}

/**
 * A value only this install can compute, the same every time, for a purpose.
 * The purpose gets a key of its own, so a token reveals nothing about the key
 * that encrypts the secrets, nor about tokens made for anything else.
 */
export function installToken(purpose: string, value: string): string {
  const derived = Buffer.from(hkdfSync("sha256", key(), "", `enerthya:${purpose}`, 32));
  return createHmac("sha256", derived).update(value).digest("hex").slice(0, 32);
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptSecret(payload: string): string {
  const [version, iv, tag, ciphertext] = payload.split(".");
  if (version !== VERSION || !iv || !tag || !ciphertext) {
    throw new Error("Unsupported secret format");
  }
  const decipher = createDecipheriv(ALGORITHM, key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

const BACKUP_MAGIC = Buffer.from("b1v2");

/**
 * AES-256-GCM for backup bytes (application archives, database dumps). The
 * format is magic || iv || tag || ciphertext. Backups written before this
 * existed have no magic and are returned as-is, so old restores keep working.
 */
export function encryptBackup(plaintext: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([BACKUP_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptBackup(payload: Buffer): Buffer {
  if (
    payload.length < BACKUP_MAGIC.length + 12 + 16 ||
    !payload.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)
  ) {
    return payload;
  }
  const offset = BACKUP_MAGIC.length;
  const iv = payload.subarray(offset, offset + 12);
  const tag = payload.subarray(offset + 12, offset + 28);
  const ciphertext = payload.subarray(offset + 28);
  const decipher = createDecipheriv(ALGORITHM, key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
