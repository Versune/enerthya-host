export type Role = "owner" | "admin" | "member";

const RANK: Record<Role, number> = { member: 1, admin: 2, owner: 3 };

/**
 * owner > admin > member. Every member may deploy and roll back (recorded with
 * the requester); settings, members and other writes require admin.
 */
export function roleAtLeast(role: Role, required: Role): boolean {
  return RANK[role] >= RANK[required];
}

/** Members can deploy/rollback; settings and membership changes need admin. */
export function canDeploy(role: Role): boolean {
  return roleAtLeast(role, "member");
}
