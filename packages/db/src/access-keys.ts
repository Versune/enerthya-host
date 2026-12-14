import { and, count, desc, eq, gt, isNull, lt, or } from "drizzle-orm";
import type { Database } from "./client";
import type { Role } from "./members";
import { accessKeys, members, organizations, users } from "./schema";

export type AccessKeySummary = {
  id: string;
  name: string;
  hint: string;
  canDeploy: boolean;
  createdBy: string;
  expiresAt: Date;
  lastUsedAt: Date | null;
  createdAt: Date;
};

export async function selectAccessKeys(
  db: Database,
  organizationId: string,
): Promise<AccessKeySummary[]> {
  return db
    .select({
      id: accessKeys.id,
      name: accessKeys.name,
      hint: accessKeys.hint,
      canDeploy: accessKeys.canDeploy,
      createdBy: users.name,
      expiresAt: accessKeys.expiresAt,
      lastUsedAt: accessKeys.lastUsedAt,
      createdAt: accessKeys.createdAt,
    })
    .from(accessKeys)
    .innerJoin(members, eq(accessKeys.memberId, members.id))
    .innerJoin(users, eq(members.userId, users.id))
    .where(eq(members.organizationId, organizationId))
    .orderBy(desc(accessKeys.createdAt), desc(accessKeys.id));
}

export async function countAccessKeys(db: Database, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(accessKeys)
    .innerJoin(members, eq(accessKeys.memberId, members.id))
    .where(eq(members.organizationId, organizationId));
  return Number(row?.value ?? 0);
}

/** False when the person is no longer a member of the organization. */
export async function insertAccessKey(
  db: Database,
  owner: { organizationId: string; userId: string },
  values: Omit<typeof accessKeys.$inferInsert, "memberId">,
): Promise<boolean> {
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, owner.organizationId), eq(members.userId, owner.userId)))
    .limit(1);
  if (!member) return false;
  await db.insert(accessKeys).values({ ...values, memberId: member.id });
  return true;
}

export async function deleteAccessKey(
  db: Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const [owned] = await db
    .select({ id: accessKeys.id })
    .from(accessKeys)
    .innerJoin(members, eq(accessKeys.memberId, members.id))
    .where(and(eq(accessKeys.id, id), eq(members.organizationId, organizationId)))
    .limit(1);
  if (!owned) return false;
  const rows = await db
    .delete(accessKeys)
    .where(eq(accessKeys.id, owned.id))
    .returning({ id: accessKeys.id });
  return rows.length > 0;
}

export type AccessKeyHolder = {
  id: string;
  name: string;
  canDeploy: boolean;
  /** What its creator may do today, which can be less than when it was made. */
  role: Role;
  organizationId: string;
  organizationName: string;
  expiresAt: Date;
};

/** Which organization a key opens, or null when it is unknown or expired. */
export async function selectAccessKeyHolder(
  db: Database,
  keyHash: string,
  now = new Date(),
): Promise<AccessKeyHolder | null> {
  const [row] = await db
    .select({
      id: accessKeys.id,
      name: accessKeys.name,
      canDeploy: accessKeys.canDeploy,
      role: members.role,
      organizationId: organizations.id,
      organizationName: organizations.name,
      expiresAt: accessKeys.expiresAt,
    })
    .from(accessKeys)
    .innerJoin(members, eq(accessKeys.memberId, members.id))
    .innerJoin(organizations, eq(members.organizationId, organizations.id))
    .where(and(eq(accessKeys.keyHash, keyHash), gt(accessKeys.expiresAt, now)))
    .limit(1);
  return row ?? null;
}

/** Writes at most once a minute, so a busy assistant does not mean a busy table. */
export async function touchAccessKey(db: Database, id: string, now = new Date()): Promise<void> {
  const minuteAgo = new Date(now.getTime() - 60_000);
  await db
    .update(accessKeys)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(accessKeys.id, id),
        or(isNull(accessKeys.lastUsedAt), lt(accessKeys.lastUsedAt, minuteAgo)),
      ),
    );
}
