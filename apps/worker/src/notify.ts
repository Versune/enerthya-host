import { decryptSecret } from "@enerthya/core/crypto";
import type { NotificationEvent } from "@enerthya/core/notification-events";
import { smtpConfigFromEnv } from "@enerthya/core/smtp";
import {
  claimNotice,
  clearNotice,
  type DeliveryTarget,
  getDb,
  type NoticeScope,
  selectApplicationBackupJob,
  selectBackupJob,
  selectDeliveryTargets,
} from "@enerthya/db";
import { render } from "@react-email/render";
import nodemailer, { type Transporter } from "nodemailer";
import { createElement } from "react";
import { FailureEmail } from "./email/failure";
import { logger } from "./log";

export type Notice = {
  event: NotificationEvent;
  /** What happened, such as "Deployment failed". */
  title: string;
  /** What it happened to: an application, a database or a hostname. */
  subject: string;
  error: string;
  footnote: string;
  /** The page of the panel that shows it, from the root. */
  path: string;
  /** What a webhook receives besides `event` and `error`. */
  data: Record<string, string>;
};

/** A failure that lasts is reported again after this long. */
const REPEAT_MS = 24 * 3_600_000;
const REPEATS = "Repeated once a day until it works again.";
/** Discord refuses a message over 2000 characters. */
const DISCORD_MAX = 1_900;

/** The page of the panel that shows it, or null when the worker was not told where the panel is. */
function panelLink(notice: Notice): string | null {
  const panel = process.env.BETTER_AUTH_URL;
  return panel ? `${panel.replace(/\/$/, "")}${notice.path}` : null;
}

/** The message an email and Discord carry. */
export function formatNotice(notice: Notice): string {
  const link = panelLink(notice);
  return [
    `${notice.title}: ${notice.subject}`,
    notice.error,
    notice.footnote,
    ...(link ? [`Open in the panel: ${link}`] : []),
  ].join("\n");
}

/** The error gives way when it is too long: the link under it is how to read the rest. */
function formatForDiscord(notice: Notice): string {
  const room = DISCORD_MAX - formatNotice({ ...notice, error: "" }).length;
  const error = notice.error.length > room ? `${notice.error.slice(0, room - 1)}…` : notice.error;
  return formatNotice({ ...notice, error });
}

type EmailConfig = { to?: string };

/** One relay for the install; built once and reused by every message. */
let transport: Transporter | null = null;

function mailer(): Transporter | null {
  const config = smtpConfigFromEnv();
  if (!config) return null;
  transport ??= nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user && config.password ? { user: config.user, pass: config.password } : undefined,
  });
  return transport;
}

async function sendEmail(target: DeliveryTarget, notice: Notice) {
  const config = JSON.parse(decryptSecret(target.configEncrypted)) as EmailConfig;
  if (!config.to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(config.to)) {
    logger.warn({ channelId: target.id }, "email channel has no valid recipient");
    return;
  }

  const smtp = smtpConfigFromEnv();
  const sender = mailer();
  if (!smtp || !sender) {
    // The channel is configured but the install is not: say so once per send
    // rather than pretending the mail went out.
    logger.warn({ channelId: target.id }, "email channel skipped: SMTP is not configured");
    return;
  }

  const html = await render(
    createElement(FailureEmail, {
      title: notice.title,
      subject: notice.subject,
      error: notice.error,
      footnote: notice.footnote,
      path: notice.path,
      panelUrl: process.env.BETTER_AUTH_URL,
    }),
  );

  await sender.sendMail({
    from: smtp.from,
    to: config.to,
    subject: `${notice.title}: ${notice.subject}`,
    text: formatNotice(notice),
    html,
  });
}

/**
 * Sends a notice to each channel. One that refuses is logged and skipped: a bad
 * webhook must not stop the others, and never the work that failed.
 */
async function deliver(targets: DeliveryTarget[], notice: Notice): Promise<void> {
  for (const target of targets) {
    try {
      if (target.type === "email") {
        await sendEmail(target, notice);
        continue;
      }

      const { url } = JSON.parse(decryptSecret(target.configEncrypted)) as { url?: string };
      if (!url) continue;
      const body =
        target.type === "discord"
          ? {
              content: formatForDiscord(notice),
              // A name or an error is not allowed to ping a whole server.
              allowed_mentions: { parse: [] },
            }
          : { event: notice.event, ...notice.data, error: notice.error };
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        // The URL was validated as a public https endpoint at insert time, but
        // a redirect could still point the worker at loopback or an internal
        // address. Refuse redirects rather than follow an unvalidated hop.
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        logger.warn(
          { channelId: target.id, status: response.status },
          "channel refused the notice",
        );
      }
    } catch (error) {
      logger.error(
        { channelId: target.id, err: error instanceof Error ? error.message : String(error) },
        "channel failed",
      );
    }
  }
}

/** Reports one event once. Never throws: a notice explains a failure, it is not one. */
async function report(scope: NoticeScope, notice: Notice): Promise<void> {
  const targets = await selectDeliveryTargets(getDb(), scope, notice.event).catch(() => []);
  await deliver(targets, notice);
}

/**
 * Reports a failure that can last: now, and once a day until `reportRecovery`.
 * Without a channel nothing is recorded, so the first one added still hears it.
 */
async function reportLasting(key: string, scope: NoticeScope, notice: Notice): Promise<void> {
  try {
    const db = getDb();
    const targets = await selectDeliveryTargets(db, scope, notice.event);
    if (targets.length === 0) return;
    if (!(await claimNotice(db, key, new Date(Date.now() - REPEAT_MS)))) return;
    await deliver(targets, notice);
  } catch (error) {
    logger.error(
      { key, err: error instanceof Error ? error.message : String(error) },
      "could not report a failure",
    );
  }
}

async function reportRecovery(key: string): Promise<void> {
  await clearNotice(getDb(), key).catch((error: unknown) =>
    logger.warn(
      { key, err: error instanceof Error ? error.message : String(error) },
      "could not forget a notice",
    ),
  );
}

export function notifyFailure(failure: {
  applicationName: string;
  applicationId: string;
  deploymentId: string;
  error: string;
}): Promise<void> {
  const { applicationName, applicationId, deploymentId, error } = failure;
  return report(
    { applicationId },
    {
      event: "deployment.failed",
      title: "Deployment failed",
      subject: applicationName,
      error,
      footnote: `deployment ${deploymentId.slice(0, 8)}`,
      path: `/deployments/${deploymentId}`,
      data: { applicationName, applicationId, deploymentId },
    },
  );
}

const databaseKey = (databaseId: string) => `backup:${databaseId}`;
const domainKey = (domainId: string) => `domain:${domainId}`;
const PANEL_KEY = "backup:panel";

export async function notifyBackupFailure(backupId: string, error: string): Promise<void> {
  const backup = await selectBackupJob(getDb(), backupId).catch(() => null);
  if (!backup) return;
  const { databaseId, databaseName } = backup;
  await reportLasting(
    databaseKey(databaseId),
    { databaseId },
    {
      event: "backup.failed",
      title: "Backup failed",
      subject: databaseName,
      error,
      footnote: REPEATS,
      path: `/databases/${databaseId}/backups`,
      data: { databaseName, databaseId, backupId },
    },
  );
}

export function notifyBackupRecovery(databaseId: string): Promise<void> {
  return reportRecovery(databaseKey(databaseId));
}

const applicationBackupKey = (applicationId: string) => `backup:application:${applicationId}`;

/** A failing data-folder backup repeats daily until one succeeds again. */
export async function notifyApplicationBackupFailure(
  backupId: string,
  error: string,
): Promise<void> {
  const backup = await selectApplicationBackupJob(getDb(), backupId).catch(() => null);
  if (!backup) return;
  const { applicationId, applicationName } = backup;
  await reportLasting(
    applicationBackupKey(applicationId),
    { applicationId },
    {
      event: "backup.failed",
      title: "Backup failed",
      subject: applicationName,
      error,
      footnote: REPEATS,
      path: `/applications/${applicationId}/backups`,
      data: { applicationName, applicationId, backupId },
    },
  );
}

export function notifyApplicationBackupRecovery(applicationId: string): Promise<void> {
  return reportRecovery(applicationBackupKey(applicationId));
}

const applicationBackupDrillKey = (backupId: string) => `backup:application:drill:${backupId}`;

/** A drill on another host failed; repeat once a day until one succeeds. */
export async function notifyApplicationBackupDrillFailure(
  backupId: string,
  error: string,
): Promise<void> {
  const backup = await selectApplicationBackupJob(getDb(), backupId).catch(() => null);
  if (!backup) return;
  await reportLasting(
    applicationBackupDrillKey(backupId),
    { applicationId: backup.applicationId },
    {
      event: "backup.failed",
      title: "Backup drill failed",
      subject: backup.applicationName,
      error,
      footnote: REPEATS,
      path: `/applications/${backup.applicationId}/backups`,
      data: {
        applicationName: backup.applicationName,
        applicationId: backup.applicationId,
        backupId,
        drill: "true",
      },
    },
  );
}

export function notifyApplicationBackupDrillRecovery(backupId: string): Promise<void> {
  return reportRecovery(applicationBackupDrillKey(backupId));
}

/** The copy of the panel holds every organization, so it is the install's to hear. */
export function notifyPanelBackupFailure(backupId: string, error: string): Promise<void> {
  return reportLasting(PANEL_KEY, "install", {
    event: "backup.failed",
    title: "Backup failed",
    subject: "the panel itself",
    error,
    footnote: REPEATS,
    path: "/panel-backup",
    data: { target: "panel", backupId },
  });
}

export function notifyPanelBackupRecovery(): Promise<void> {
  return reportRecovery(PANEL_KEY);
}

/** A remote/off-site restore drill failed; repeat until a later drill succeeds. */
export function notifyPanelBackupDrillFailure(backupId: string, error: string): Promise<void> {
  return reportLasting(`panel-backup-drill:${backupId}`, "install", {
    event: "backup.failed",
    title: "Backup drill failed",
    subject: "the panel's off-site copy",
    error,
    footnote: REPEATS,
    path: "/panel-backup",
    data: { target: "panel", backupId, drill: "true" },
  });
}

export function notifyPanelBackupDrillRecovery(backupId: string): Promise<void> {
  return reportRecovery(`panel-backup-drill:${backupId}`);
}

export function notifyDomainFailure(
  domain: { id: string; hostname: string; applicationId: string; applicationName: string },
  detail: string,
): Promise<void> {
  const { id, hostname, applicationId, applicationName } = domain;
  return reportLasting(
    domainKey(id),
    { applicationId },
    {
      event: "domain.failed",
      title: "Domain stopped working",
      subject: hostname,
      error: detail,
      footnote: `${applicationName}. ${REPEATS}`,
      path: `/applications/${applicationId}`,
      data: { hostname, domainId: id, applicationName, applicationId },
    },
  );
}

export function notifyDomainRecovery(domainId: string): Promise<void> {
  return reportRecovery(domainKey(domainId));
}

const applicationKey = (applicationId: string) => `application:${applicationId}`;
const memoryKey = (target: string) => `memory:${target}`;

export function notifyApplicationDown(
  application: { id: string; name: string },
  detail: string,
): Promise<void> {
  const { id, name } = application;
  return reportLasting(
    applicationKey(id),
    { applicationId: id },
    {
      event: "application.failed",
      title: "Application stopped working",
      subject: name,
      error: detail,
      footnote: REPEATS,
      path: `/applications/${id}`,
      data: { applicationName: name, applicationId: id },
    },
  );
}

export function notifyApplicationRecovery(applicationId: string): Promise<void> {
  return reportRecovery(applicationKey(applicationId));
}

/** The machine is every organization's, so its memory is the install's to hear. */
export function notifyMemoryHigh(
  target: { id: string; name: string } | "host",
  detail: string,
): Promise<void> {
  const host = target === "host";
  return reportLasting(
    memoryKey(host ? "host" : target.id),
    host ? "install" : { applicationId: target.id },
    {
      event: "memory.high",
      title: "Memory running out",
      subject: host ? "the server itself" : target.name,
      error: detail,
      footnote: "Repeated once a day until there is room again.",
      path: host ? "/" : `/applications/${target.id}`,
      data: host
        ? { target: "server" }
        : { applicationName: target.name, applicationId: target.id },
    },
  );
}

export function notifyMemoryRecovery(target: string): Promise<void> {
  return reportRecovery(memoryKey(target));
}

const diskKey = (target: string) => `disk:${target}`;

/** The disk that holds the containers of the install or of one remote server. */
export function notifyDiskHigh(
  target: { serverId?: string; name: string },
  detail: string,
): Promise<void> {
  const scope: NoticeScope = target.serverId ? { serverId: target.serverId } : "install";
  return reportLasting(diskKey(target.serverId ?? "host"), scope, {
    event: "disk.high",
    title: "Disk running out",
    subject: target.name,
    error: detail,
    footnote: "Repeated once a day until there is room again.",
    path: target.serverId ? "/servers" : "/",
    data: target.serverId
      ? { target: "server", serverId: target.serverId, serverName: target.name }
      : { target: "host" },
  });
}

export function notifyDiskRecovery(target: string): Promise<void> {
  return reportRecovery(diskKey(target));
}
