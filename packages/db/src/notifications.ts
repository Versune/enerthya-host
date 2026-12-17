import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "./client";
import {
  applications,
  databases,
  environments,
  members,
  notificationChannels,
  projects,
  sentNotices,
  servers,
  users,
} from "./schema";

export type NotificationChannelSummary = {
  id: string;
  name: string;
  type: (typeof notificationChannels.$inferSelect)["type"];
  events: string[];
  enabled: boolean;
};

export type DeliveryTarget = {
  id: string;
  type: NotificationChannelSummary["type"];
  configEncrypted: string;
  events: string[];
};

export async function selectNotificationChannels(
  db: Database,
  organizationId: string,
): Promise<NotificationChannelSummary[]> {
  return db
    .select({
      id: notificationChannels.id,
      name: notificationChannels.name,
      type: notificationChannels.type,
      events: notificationChannels.events,
      enabled: notificationChannels.enabled,
    })
    .from(notificationChannels)
    .where(eq(notificationChannels.organizationId, organizationId))
    .orderBy(desc(notificationChannels.createdAt));
}

export async function insertNotificationChannel(
  db: Database,
  input: {
    id: string;
    organizationId: string;
    name: string;
    type: DeliveryTarget["type"];
    configEncrypted: string;
    events: string[];
  },
): Promise<void> {
  await db.insert(notificationChannels).values(input);
}

export async function deleteNotificationChannel(
  db: Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .delete(notificationChannels)
    .where(
      and(eq(notificationChannels.id, id), eq(notificationChannels.organizationId, organizationId)),
    )
    .returning({ id: notificationChannels.id });
  return rows.length > 0;
}

export async function updateNotificationEvents(
  db: Database,
  organizationId: string,
  id: string,
  events: string[],
): Promise<boolean> {
  const rows = await db
    .update(notificationChannels)
    .set({ events })
    .where(
      and(eq(notificationChannels.id, id), eq(notificationChannels.organizationId, organizationId)),
    )
    .returning({ id: notificationChannels.id });
  return rows.length > 0;
}

/** Whose channels hear about a failure. `install` is the account that set it up. */
export type NoticeScope =
  | { applicationId: string }
  | { databaseId: string }
  | { serverId: string }
  | "install";

function organizationsOf(db: Database, scope: NoticeScope) {
  if (scope === "install") {
    return db
      .select({ id: members.organizationId })
      .from(members)
      .innerJoin(users, eq(members.userId, users.id))
      .where(and(eq(users.installOwner, true), eq(members.role, "owner")));
  }
  if ("serverId" in scope) {
    return db
      .select({ id: servers.organizationId })
      .from(servers)
      .where(eq(servers.id, scope.serverId));
  }
  const owned = db
    .select({ id: projects.organizationId })
    .from(projects)
    .innerJoin(environments, eq(projects.id, environments.projectId));
  return "applicationId" in scope
    ? owned
        .innerJoin(applications, eq(environments.id, applications.environmentId))
        .where(eq(applications.id, scope.applicationId))
    : owned
        .innerJoin(databases, eq(environments.id, databases.environmentId))
        .where(eq(databases.id, scope.databaseId));
}

/** The enabled channels in scope that asked for this event. */
export async function selectDeliveryTargets(
  db: Database,
  scope: NoticeScope,
  event: string,
): Promise<DeliveryTarget[]> {
  const rows = await db
    .select({
      id: notificationChannels.id,
      type: notificationChannels.type,
      configEncrypted: notificationChannels.configEncrypted,
      events: notificationChannels.events,
    })
    .from(notificationChannels)
    .where(
      and(
        inArray(notificationChannels.organizationId, organizationsOf(db, scope)),
        eq(notificationChannels.enabled, true),
      ),
    );

  return rows.filter((row) => row.events.includes(event));
}

/** Rows of things that were deleted while they failed; nothing else drops them. */
const FORGOTTEN_AFTER_MS = 7 * 24 * 3_600_000;

/**
 * Takes the right to send one notice. False when it was already sent after
 * `before`, by this worker or by another one.
 */
export async function claimNotice(db: Database, id: string, before: Date): Promise<boolean> {
  await db
    .delete(sentNotices)
    .where(lt(sentNotices.sentAt, new Date(Date.now() - FORGOTTEN_AFTER_MS)));
  const rows = await db
    .insert(sentNotices)
    .values({ id })
    .onConflictDoUpdate({
      target: sentNotices.id,
      set: { sentAt: sql`now()` },
      setWhere: lt(sentNotices.sentAt, before),
    })
    .returning({ id: sentNotices.id });
  return rows.length > 0;
}

/** Forgets a notice, so the next failure is reported at once. */
export async function clearNotice(db: Database, id: string): Promise<void> {
  await db.delete(sentNotices).where(eq(sentNotices.id, id));
}
