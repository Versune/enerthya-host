import { randomUUID } from "node:crypto";
import { encryptSecret } from "@enerthya/core/crypto";
import {
  deleteNotificationChannel,
  getDb,
  insertNotificationChannel,
  type NotificationChannelSummary,
  selectNotificationChannels,
} from "@enerthya/db";
import type { NotificationInput } from "@/lib/validation/notification";

export type ChannelRow = NotificationChannelSummary;

export function listChannels(organizationId: string): Promise<ChannelRow[]> {
  return selectNotificationChannels(getDb(), organizationId);
}

export async function addChannel(organizationId: string, input: NotificationInput): Promise<void> {
  // The secret stays the destination only; SMTP settings live in the install's
  // environment, shared by every email channel.
  const config = input.type === "email" ? { to: input.to } : { url: input.url };
  await insertNotificationChannel(getDb(), {
    id: randomUUID(),
    organizationId,
    name: input.name,
    type: input.type,
    configEncrypted: encryptSecret(JSON.stringify(config)),
    events: input.events,
  });
}

export function removeChannel(organizationId: string, id: string): Promise<boolean> {
  return deleteNotificationChannel(getDb(), organizationId, id);
}
