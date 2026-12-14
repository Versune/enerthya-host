import { randomUUID } from "node:crypto";
import { generateAccessKey, hashAccessKey, isAccessKey } from "@enerthya/core/access-key";
import {
  type AccessKeyHolder,
  type AccessKeySummary,
  countAccessKeys,
  deleteAccessKey,
  getDb,
  insertAccessKey,
  selectAccessKeyHolder,
  selectAccessKeys,
  touchAccessKey,
} from "@enerthya/db";
import { MAX_ACCESS_KEYS_PER_ORGANIZATION, QuotaExceededError } from "./quota";
import type { AccessKeyInput } from "./validation/access-key";

export type AccessKeyRow = AccessKeySummary;

const DAY_MS = 86_400_000;

export function listAccessKeys(organizationId: string): Promise<AccessKeyRow[]> {
  return selectAccessKeys(getDb(), organizationId);
}

/** The only moment the key exists in the clear: it is returned and forgotten. */
export async function createAccessKey(
  owner: { organizationId: string; userId: string },
  input: AccessKeyInput,
): Promise<string | null> {
  const db = getDb();
  if ((await countAccessKeys(db, owner.organizationId)) >= MAX_ACCESS_KEYS_PER_ORGANIZATION) {
    throw new QuotaExceededError(
      `This organization already has ${MAX_ACCESS_KEYS_PER_ORGANIZATION} access keys. Remove one first.`,
    );
  }
  const { key, hash, hint } = generateAccessKey();
  const stored = await insertAccessKey(db, owner, {
    id: randomUUID(),
    name: input.name,
    keyHash: hash,
    hint,
    canDeploy: input.canDeploy,
    expiresAt: new Date(Date.now() + input.days * DAY_MS),
  });
  return stored ? key : null;
}

export function removeAccessKey(organizationId: string, id: string): Promise<boolean> {
  return deleteAccessKey(getDb(), organizationId, id);
}

/** Which organization a key opens. Null for an unknown, removed or expired one. */
export async function holderOfAccessKey(key: string): Promise<AccessKeyHolder | null> {
  if (!isAccessKey(key)) return null;
  const db = getDb();
  const holder = await selectAccessKeyHolder(db, hashAccessKey(key));
  // The date is for the person reading the list; failing to write it is no
  // reason to refuse a good key.
  if (holder) await touchAccessKey(db, holder.id).catch(() => undefined);
  return holder;
}

/** Where an assistant connects. */
export function assistantAddress(): string {
  const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/api/mcp`;
}

/** True when the key would cross a network in the clear. */
export function isExposedAddress(address: string): boolean {
  const { protocol, hostname } = new URL(address);
  return protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}
