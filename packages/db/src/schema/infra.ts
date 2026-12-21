import { relations } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { members, organizations, users } from "./auth";
import {
  applicationKind,
  applicationSource,
  backupDestination,
  backupStatus,
  buildType,
  databaseEngine,
  databaseStatus,
  deploymentServiceStatus,
  deploymentStatus,
  deploymentStepName,
  deploymentStepStatus,
  domainStatus,
  environmentKind,
  notificationType,
  serverStatus,
} from "./enums";

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/**
 * Every secret in this file is stored encrypted with AES-256-GCM and the
 * ENCRYPTION_KEY from the environment. Columns ending in `_encrypted` never
 * hold plaintext and are never selected into an API response as-is.
 */

export const servers = pgTable(
  "server",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    host: text("host").notNull(),
    port: integer("port").notNull().default(22),
    username: text("username").notNull().default("root"),
    privateKeyEncrypted: text("private_key_encrypted"),
    isLocal: boolean("is_local").notNull().default(false),
    status: serverStatus("status").notNull().default("pending"),
    dockerVersion: text("docker_version"),
    /** The runtime the probe found: "docker" or "podman". */
    runtime: text("runtime"),
    /** The daemon socket the probe found, so a deploy does not have to guess. */
    socketPath: text("socket_path"),
    /** The last probe attempt, successful or not. */
    lastProbeAt: timestamp("last_probe_at", { withTimezone: true }),
    /** Why the last probe failed; kept so the panel can show it. */
    lastProbeError: text("last_probe_error"),
    // SHA256 base64 of the host key, pinned on first successful probe.
    hostKeyFingerprint: text("host_key_fingerprint"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** An admin gave ports 80 and 443 of this remote server to the proxy. */
    servesDomains: boolean("serves_domains").notNull().default(false),
    /**
     * There may be a proxy over there: true from the moment one is asked for
     * until it is seen to be gone, so no server is forgotten with one on it.
     */
    proxyInstalled: boolean("proxy_installed").notNull().default(false),
    /** When that proxy last took its routes; null until it first does. */
    proxySeenAt: timestamp("proxy_seen_at", { withTimezone: true }),
    /** Why the last attempt failed; null while it works. */
    proxyError: text("proxy_error"),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("server_org_name_idx").on(table.organizationId, table.name)],
);

export const projects = pgTable(
  "project",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("project_org_slug_idx").on(table.organizationId, table.slug)],
);

export const environments = pgTable(
  "environment",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    kind: environmentKind("kind").notNull().default("production"),
    createdAt,
  },
  (table) => [uniqueIndex("environment_project_slug_idx").on(table.projectId, table.slug)],
);

export const applications = pgTable(
  "application",
  {
    id: text("id").primaryKey(),
    environmentId: text("environment_id")
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    serverId: text("server_id").references(() => servers.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),

    sourceType: applicationSource("source_type").notNull(),
    kind: applicationKind("kind").notNull().default("web"),
    gitUrl: text("git_url"),
    gitBranch: text("git_branch").notNull().default("main"),
    gitProvider: text("git_provider"),
    dockerImage: text("docker_image"),
    /** Registry host to send the credentials to; null derives it from the image. */
    registryHost: text("registry_host"),
    /** Username for pulling a private image; null means anonymous. */
    registryUsername: text("registry_username"),
    /** Registry token, AES-256-GCM; never selected into an API response. */
    registryTokenEncrypted: text("registry_token_encrypted"),

    buildType: buildType("build_type").notNull().default("nixpacks"),
    dockerfilePath: text("dockerfile_path"),
    composePath: text("compose_path"),
    baseDirectory: text("base_directory"),

    port: integer("port").notNull().default(3000),
    healthcheckPath: text("healthcheck_path").notNull().default("/"),
    healthcheckIntervalSeconds: integer("healthcheck_interval_seconds").notNull().default(10),
    replicas: integer("replicas").notNull().default(1),
    autoDeploy: boolean("auto_deploy").notNull().default(true),
    /** Deployment logs older than this many days are cleared; 0 keeps them. */
    logRetentionDays: integer("log_retention_days").notNull().default(7),
    /** Pull requests against gitBranch get a throwaway application and domain. */
    previewsEnabled: boolean("previews_enabled").notNull().default(false),
    /** Queue a Trivy scan of the image every successful deployment produces. */
    scanOnDeploy: boolean("scan_on_deploy").notNull().default(false),
    /** The base hostname previews live under, e.g. previews.example.com. */
    previewDomain: text("preview_domain"),
    /** Set on an application the panel created for one pull request. */
    previewParentId: text("preview_parent_id").references((): AnyPgColumn => applications.id, {
      onDelete: "cascade",
    }),
    previewNumber: integer("preview_number"),

    /** Legacy plaintext column. New rows leave it null; reads backfill it into
     * webhookSecretEncrypted and a later release drops it. */
    /**
     * Bind mounts for a service: the files a background process reads, kept on
     * the host under /data/enerthya/apps/<applicationId>/ and mounted into the
     * container. A web application has none.
     */
    volumes: jsonb("volumes").$type<{ source: string; target: string }[]>(),
    /** Folders in the container kept in a named volume across deployments. */
    dataPaths: jsonb("data_paths").$type<string[]>(),
    /** Hours between automatic data-folder backups; null means no schedule. */
    backupIntervalHours: integer("backup_interval_hours"),
    /** Days a successful data-folder backup is kept before retention removes it. */
    backupRetentionDays: integer("backup_retention_days"),
    /** When the scheduler last enqueued a data-folder backup for this application. */
    lastBackupAt: timestamp("last_backup_at", { withTimezone: true }),
    /** What each container of the application may use; see core/resources. */
    memoryMb: integer("memory_mb").notNull().default(512),
    cpuMillis: integer("cpu_millis").notNull().default(1000),
    webhookSecret: text("webhook_secret"),
    webhookSecretEncrypted: text("webhook_secret_encrypted"),
    deployKeyEncrypted: text("deploy_key_encrypted"),

    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("application_env_slug_idx").on(table.environmentId, table.slug),
    uniqueIndex("application_preview_number_idx").on(table.previewParentId, table.previewNumber),
    index("application_server_id_idx").on(table.serverId),
    index("application_preview_parent_idx").on(table.previewParentId),
  ],
);

export const deployments = pgTable(
  "deployment",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    /**
     * The server this deployment ran on, copied from the application when the
     * row is created. An application can move between hosts, and a rollback,
     * a teardown or a log read must go where the container actually is.
     */
    serverId: text("server_id").references(() => servers.id, { onDelete: "set null" }),
    status: deploymentStatus("status").notNull().default("queued"),
    commitSha: text("commit_sha"),
    imageTag: text("image_tag"),
    containerId: text("container_id"),
    /** Host port the runtime published, so a domain can be pointed at it. */
    hostPort: integer("host_port"),
    logPath: text("log_path"),
    /** Build and deploy output, one line per step. */
    log: text("log"),
    error: text("error"),
    rollbackOfId: text("rollback_of_id").references((): AnyPgColumn => deployments.id, {
      onDelete: "set null",
    }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [
    index("deployment_application_idx").on(table.applicationId, table.createdAt),
    index("deployment_status_idx").on(table.status),
    index("deployment_server_idx").on(table.serverId),
  ],
);

/**
 * One row per step of a deployment. The status on `deployment` says how far the
 * deployment got; this says which work is finished, so a retried job resumes
 * instead of cloning the repository again.
 */
export const deploymentSteps = pgTable(
  "deployment_step",
  {
    // One row per (deployment, step); the id is that pair, so a re-recorded
    // step updates instead of duplicating.
    id: text("id").primaryKey(),
    deploymentId: text("deployment_id")
      .notNull()
      .references(() => deployments.id, { onDelete: "cascade" }),
    name: deploymentStepName("name").notNull(),
    status: deploymentStepStatus("status").notNull().default("pending"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error"),
  },
  (table) => [uniqueIndex("deployment_step_key_idx").on(table.deploymentId, table.name)],
);

/**
 * One row per execution attempt of a deployment. The heartbeat lets the
 * reconciler tell a live worker from one that died mid-build; without it a
 * resumed deployment could run twice or a dead one could stay claimed forever.
 */
export const deploymentAttempts = pgTable(
  "deployment_attempt",
  {
    id: text("id").primaryKey(),
    deploymentId: text("deployment_id")
      .notNull()
      .references(() => deployments.id, { onDelete: "cascade" }),
    attempt: integer("attempt").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** success, failed or lost; null while the attempt is running. */
    outcome: text("outcome"),
  },
  (table) => [
    uniqueIndex("deployment_attempt_key_idx").on(table.deploymentId, table.attempt),
    index("deployment_attempt_heartbeat_idx").on(table.heartbeatAt),
  ],
);

/**
 * One row per service of a Compose deployment. The status on `deployment` says
 * whether the stack came up; this says which service did not, so the panel can
 * name the failing service instead of the whole stack.
 *
 * The id is the (deployment, service) pair, so re-planning a stack updates the
 * rows it already has instead of duplicating them.
 */
export const deploymentServices = pgTable(
  "deployment_service",
  {
    id: text("id").primaryKey(),
    deploymentId: text("deployment_id")
      .notNull()
      .references(() => deployments.id, { onDelete: "cascade" }),
    /** Service name as written in the Compose file. */
    service: text("service").notNull(),
    containerId: text("container_id"),
    status: deploymentServiceStatus("status").notNull().default("pending"),
    /** Set when the compose file declares a healthcheck for this service. */
    healthcheckUrl: text("healthcheck_url"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("deployment_service_key_idx").on(table.deploymentId, table.service)],
);

export const domains = pgTable(
  "domain",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    hostname: text("hostname").notNull(),
    isPrimary: boolean("is_primary").notNull().default(false),
    status: domainStatus("status").notNull().default("pending"),
    sslIssuedAt: timestamp("ssl_issued_at", { withTimezone: true }),
    certificateExpiresAt: timestamp("certificate_expires_at", { withTimezone: true }),
    /** What the last check found, in words an operator can act on. */
    statusDetail: text("status_detail"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    /** When it stopped working; null while it works and until it first does. */
    failingSince: timestamp("failing_since", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("domain_hostname_idx").on(table.hostname)],
);

export const environmentVariables = pgTable(
  "environment_variable",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    valueEncrypted: text("value_encrypted").notNull(),
    isBuildTime: boolean("is_build_time").notNull().default(false),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("environment_variable_app_key_idx").on(table.applicationId, table.key)],
);

export const databases = pgTable(
  "database",
  {
    id: text("id").primaryKey(),
    environmentId: text("environment_id")
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    serverId: text("server_id").references(() => servers.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    engine: databaseEngine("engine").notNull(),
    version: text("version").notNull(),
    port: integer("port").notNull(),
    volumeName: text("volume_name").notNull(),
    credentialsEncrypted: text("credentials_encrypted").notNull(),
    status: databaseStatus("status").notNull().default("provisioning"),
    /** Hours between automatic backups; null means no schedule. */
    backupIntervalHours: integer("backup_interval_hours"),
    /** Days a successful backup is kept before retention removes it. */
    backupRetentionDays: integer("backup_retention_days"),
    /** When the scheduler last enqueued a backup for this database. */
    lastBackupAt: timestamp("last_backup_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("database_env_name_idx").on(table.environmentId, table.name)],
);

export const backups = pgTable(
  "backup",
  {
    id: text("id").primaryKey(),
    databaseId: text("database_id")
      .notNull()
      .references(() => databases.id, { onDelete: "cascade" }),
    status: backupStatus("status").notNull().default("scheduled"),
    destination: backupDestination("destination").notNull().default("s3"),
    storagePath: text("storage_path"),
    /** SHA-256 of the Redis key/value digest for engines that verify by content. */
    contentDigest: text("content_digest"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    /** Set only after the dump was restored into a throwaway server. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /**
     * Per-table row counts taken at dump time. A restore made later compares
     * against these, because the source has moved on by then.
     */
    tableCounts: jsonb("table_counts").$type<{ table: string; rows: number }[]>(),
    /** The last restore check: which database it produced and how it went. */
    restoreState: text("restore_state"),
    restoredDatabase: text("restored_database"),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    restoreNote: text("restore_note"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [index("backup_database_idx").on(table.databaseId, table.createdAt)],
);

/**
 * A short-lived, single-use code the browser hands to the CLI's loopback
 * listener. Only the SHA-256 of the code is stored; redeeming deletes the row.
 */
export const cliLoginCodes = pgTable(
  "cli_login_code",
  {
    id: text("id").primaryKey(),
    /** SHA-256 of the code. The code itself is kept nowhere. */
    codeHash: text("code_hash").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    canDeploy: boolean("can_deploy").notNull().default(false),
    days: integer("days").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt,
  },
  (table) => [
    uniqueIndex("cli_login_code_hash_idx").on(table.codeHash),
    index("cli_login_code_expires_idx").on(table.expiresAt),
  ],
);

/** What one captured data folder held, recorded when the backup was verified. */
export type ApplicationBackupFolder = {
  /** The folder inside the container, such as /data. */
  path: string;
  /** The Docker volume that holds it. */
  volume: string;
  files: number;
  bytes: number;
  /** sha256 over the sorted file hashes, so a restore can prove the content. */
  manifestHash: string;
};

export const applicationBackups = pgTable(
  "application_backup",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    status: backupStatus("status").notNull().default("scheduled"),
    destination: backupDestination("destination").notNull().default("local"),
    storagePath: text("storage_path"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    /** The data folders captured and what their verification restore found. */
    folders: jsonb("folders").$type<ApplicationBackupFolder[]>(),
    /** Set only after the archive was restored and compared in a throwaway container. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    restoreState: text("restore_state"),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    restoreNote: text("restore_note"),
    /** Last restore drill of this backup; a check, not a restore. */
    drillState: text("drill_state"),
    drilledAt: timestamp("drilled_at", { withTimezone: true }),
    drillNote: text("drill_note"),
    /**
     * The host the last drill ran on: a server id, or "host" for this machine.
     * A backup that only ever been drilled on its own server is a candidate
     * for a cross-host drill.
     */
    drillServerId: text("drill_server_id"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [index("application_backup_application_idx").on(table.applicationId, table.createdAt)],
);

/**
 * A named command that runs inside the application's running container on a
 * cron schedule. The command executes in the application's container, the same
 * boundary as the web terminal, never on the host.
 */
export const applicationTasks = pgTable(
  "application_task",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    command: text("command").notNull(),
    /** Five-field cron expression, evaluated in UTC. */
    schedule: text("schedule").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** When the scheduler last queued an occurrence. */
    lastEnqueuedAt: timestamp("last_enqueued_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    /** running, succeeded or failed. */
    lastStatus: text("last_status"),
    lastOutput: text("last_output"),
    lastError: text("last_error"),
    createdAt,
    updatedAt,
  },
  (table) => [index("application_task_application_idx").on(table.applicationId, table.createdAt)],
);

/**
 * Copies of this install's own database. It belongs to the install, not to an
 * organization: it holds every organization's rows.
 */
export const panelBackups = pgTable(
  "panel_backup",
  {
    id: text("id").primaryKey(),
    status: backupStatus("status").notNull().default("scheduled"),
    destination: backupDestination("destination").notNull().default("local"),
    storagePath: text("storage_path"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    checksum: text("checksum"),
    /** Which ENCRYPTION_KEY opens the secrets inside; never the key. */
    keyFingerprint: text("key_fingerprint"),
    /** The release that wrote it: restoring needs this one or a later one. */
    version: text("version"),
    /** The image the copy came from: a restore needs that major version or later. */
    sourceImage: text("source_image"),
    /** Set only after the copy was restored into a throwaway server on this host. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /**
     * Per-table row counts taken at dump time. A later drill compares the
     * off-site copy against these, because the source has moved on by then.
     */
    tableCounts: jsonb("table_counts").$type<{ table: string; rows: number }[]>(),
    /** Set only after a cross-host drill restored this copy from off-site storage. */
    drilledAt: timestamp("drilled_at", { withTimezone: true }),
    drillState: text("drill_state"),
    drillNote: text("drill_note"),
    note: text("note"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [index("panel_backup_created_idx").on(table.createdAt)],
);

export const notificationChannels = pgTable(
  "notification_channel",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: notificationType("type").notNull(),
    configEncrypted: text("config_encrypted").notNull(),
    events: jsonb("events").$type<string[]>().notNull().default([]),
    enabled: boolean("enabled").notNull().default(true),
    createdAt,
    updatedAt,
  },
  (table) => [index("notification_channel_org_idx").on(table.organizationId)],
);

export type ImageScanFinding = {
  id: string;
  package: string;
  installedVersion: string;
  fixedVersion: string | null;
  severity: string;
  title: string | null;
  target: string;
};

/**
 * One vulnerability scan of the image a deployment produced. The findings are
 * stored with the scan so the panel can show what was true when it ran.
 */
/**
 * Container output the worker collects while an application serves. It is the
 * application's runtime history, separate from the build/deploy steps.
 */
export const runtimeLogs = pgTable(
  "runtime_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    containerId: text("container_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    message: text("message").notNull(),
  },
  (table) => [
    index("runtime_log_application_at_idx").on(table.applicationId, table.at),
    index("runtime_log_at_idx").on(table.at),
  ],
);

/**
 * The last Docker timestamp already stored for a container. Docker reports
 * nanoseconds and the cursor keeps the text, so the next poll neither repeats
 * the last batch nor skips a line in the same second.
 */
export const runtimeLogCursors = pgTable("runtime_log_cursor", {
  containerId: text("container_id").primaryKey(),
  lastTimestamp: text("last_timestamp").notNull(),
  updatedAt,
});

export const imageScans = pgTable(
  "image_scan",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    imageTag: text("image_tag").notNull(),
    status: text("status").notNull().default("queued"),
    critical: integer("critical").notNull().default(0),
    high: integer("high").notNull().default(0),
    medium: integer("medium").notNull().default(0),
    low: integer("low").notNull().default(0),
    unknown: integer("unknown").notNull().default(0),
    total: integer("total").notNull().default(0),
    fixable: integer("fixable").notNull().default(0),
    findings: jsonb("findings").$type<ImageScanFinding[]>(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [index("image_scan_application_idx").on(table.applicationId, table.createdAt)],
);

/**
 * An S3-compatible bucket the worker uploads verified backups to. The keys are
 * encrypted at rest and never returned by the API. When an organization has
 * more than one, the oldest is the active destination.
 */
export const storageProviders = pgTable(
  "storage_provider",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    endpoint: text("endpoint").notNull(),
    region: text("region").notNull().default("auto"),
    bucket: text("bucket").notNull(),
    accessKeyEncrypted: text("access_key_encrypted").notNull(),
    secretKeyEncrypted: text("secret_key_encrypted").notNull(),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("storage_provider_org_name_idx").on(table.organizationId, table.name)],
);

/**
 * A key an assistant reads one organization with. It belongs to a membership,
 * not to an account: when the person leaves the organization, or it is deleted,
 * the row goes and the key stops working with no step anybody can forget.
 */
export const accessKeys = pgTable(
  "access_key",
  {
    id: text("id").primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** SHA-256 of the key. The key itself is shown once and kept nowhere. */
    keyHash: text("key_hash").notNull(),
    /** Its last four characters, to recognise it in the list. */
    hint: text("hint").notNull(),
    /** Every key reads. This one may also deploy and roll back. */
    canDeploy: boolean("can_deploy").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [
    uniqueIndex("access_key_hash_idx").on(table.keyHash),
    index("access_key_member_idx").on(table.memberId),
  ],
);

/**
 * The last notice about a failure that lasts, so it is sent once a day and not
 * at every check. The row goes when the thing works again.
 */
export const sentNotices = pgTable("sent_notice", {
  /** What failed: `backup:<database>`, `backup:panel` or `domain:<domain>`. */
  id: text("id").primaryKey(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One sample a minute of the container that serves an application. The minute is
 * part of the key, so two workers writing at once leave one row. A minute with
 * no row means nobody could measure it, which the chart shows as a gap.
 */
export const applicationMetrics = pgTable(
  "application_metric",
  {
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull(),
    cpuPercent: real("cpu_percent").notNull(),
    memoryUsed: bigint("memory_used", { mode: "number" }).notNull(),
    memoryLimit: bigint("memory_limit", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.applicationId, table.at] }),
    // What the cleanup looks for, across every application.
    index("application_metric_at_idx").on(table.at),
  ],
);

/** The same for the machine the worker runs on. */
export const hostMetrics = pgTable("host_metric", {
  at: timestamp("at", { withTimezone: true }).primaryKey(),
  cpuPercent: real("cpu_percent").notNull(),
  memoryUsed: bigint("memory_used", { mode: "number" }).notNull(),
  memoryLimit: bigint("memory_limit", { mode: "number" }).notNull(),
});

/** The same for each remote server, read over SSH once a minute. */
export const serverMetrics = pgTable(
  "server_metric",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull(),
    cpuPercent: real("cpu_percent").notNull(),
    memoryUsed: bigint("memory_used", { mode: "number" }).notNull(),
    memoryLimit: bigint("memory_limit", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.serverId, table.at] }),
    index("server_metric_at_idx").on(table.at),
  ],
);

export const serversRelations = relations(servers, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [servers.organizationId],
    references: [organizations.id],
  }),
  applications: many(applications),
  databases: many(databases),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [projects.organizationId],
    references: [organizations.id],
  }),
  environments: many(environments),
}));

export const environmentsRelations = relations(environments, ({ one, many }) => ({
  project: one(projects, { fields: [environments.projectId], references: [projects.id] }),
  applications: many(applications),
  databases: many(databases),
}));

export const applicationsRelations = relations(applications, ({ one, many }) => ({
  environment: one(environments, {
    fields: [applications.environmentId],
    references: [environments.id],
  }),
  server: one(servers, { fields: [applications.serverId], references: [servers.id] }),
  deployments: many(deployments),
  domains: many(domains),
  variables: many(environmentVariables),
  tasks: many(applicationTasks),
  backups: many(applicationBackups),
}));

export const applicationTasksRelations = relations(applicationTasks, ({ one }) => ({
  application: one(applications, {
    fields: [applicationTasks.applicationId],
    references: [applications.id],
  }),
}));

export const applicationBackupsRelations = relations(applicationBackups, ({ one }) => ({
  application: one(applications, {
    fields: [applicationBackups.applicationId],
    references: [applications.id],
  }),
}));

export const deploymentsRelations = relations(deployments, ({ one, many }) => ({
  application: one(applications, {
    fields: [deployments.applicationId],
    references: [applications.id],
  }),
  rollbackOf: one(deployments, {
    fields: [deployments.rollbackOfId],
    references: [deployments.id],
    relationName: "rollback",
  }),
  services: many(deploymentServices),
}));

export const deploymentServicesRelations = relations(deploymentServices, ({ one }) => ({
  deployment: one(deployments, {
    fields: [deploymentServices.deploymentId],
    references: [deployments.id],
  }),
}));

export const domainsRelations = relations(domains, ({ one }) => ({
  application: one(applications, {
    fields: [domains.applicationId],
    references: [applications.id],
  }),
}));

export const environmentVariablesRelations = relations(environmentVariables, ({ one }) => ({
  application: one(applications, {
    fields: [environmentVariables.applicationId],
    references: [applications.id],
  }),
}));

export const databasesRelations = relations(databases, ({ one, many }) => ({
  environment: one(environments, {
    fields: [databases.environmentId],
    references: [environments.id],
  }),
  server: one(servers, { fields: [databases.serverId], references: [servers.id] }),
  backups: many(backups),
}));

export const backupsRelations = relations(backups, ({ one }) => ({
  database: one(databases, { fields: [backups.databaseId], references: [databases.id] }),
}));

export const notificationChannelsRelations = relations(notificationChannels, ({ one }) => ({
  organization: one(organizations, {
    fields: [notificationChannels.organizationId],
    references: [organizations.id],
  }),
}));
