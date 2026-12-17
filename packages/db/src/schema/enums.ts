import { pgEnum } from "drizzle-orm/pg-core";

/**
 * Postgres enums are cheap to read and expensive to change, so they are kept
 * to values the product actually branches on. Anything open-ended stays text.
 */

export const memberRole = pgEnum("member_role", ["owner", "admin", "member"]);

export const serverStatus = pgEnum("server_status", ["pending", "ready", "unreachable"]);

export const environmentKind = pgEnum("environment_kind", ["production", "staging", "preview"]);

export const applicationSource = pgEnum("application_source", ["git", "image"]);

/**
 * web answers HTTP on a port; service is a long-running process with none;
 * compose is a stack read from the repository's docker-compose.yml, where one
 * service publishes the port and the rest stay on the application network.
 */
export const applicationKind = pgEnum("application_kind", ["web", "service", "compose"]);

export const buildType = pgEnum("build_type", [
  "dockerfile",
  "nixpacks",
  "docker-compose",
  "railpack",
]);

export const deploymentStatus = pgEnum("deployment_status", [
  "queued",
  "building",
  "deploying",
  "healthcheck",
  "running",
  "failed",
  "cancelled",
  "rolled_back",
]);

export const domainStatus = pgEnum("domain_status", ["pending", "active", "failed"]);

export const databaseEngine = pgEnum("database_engine", [
  "postgres",
  "mysql",
  "mariadb",
  "redis",
  "mongodb",
]);

export const databaseStatus = pgEnum("database_status", [
  "provisioning",
  "running",
  "stopped",
  "failed",
]);

export const backupStatus = pgEnum("backup_status", [
  "scheduled",
  "running",
  "succeeded",
  "failed",
]);

export const backupDestination = pgEnum("backup_destination", ["s3", "r2", "minio", "local"]);

export const notificationType = pgEnum("notification_type", ["discord", "email", "webhook"]);

export const deploymentStepName = pgEnum("deployment_step_name", [
  "image",
  "container",
  "health",
  "swap",
]);

export const deploymentStepStatus = pgEnum("deployment_step_status", ["pending", "done", "failed"]);

/** One service of a Compose deployment: the unit the panel names when a stack fails. */
export const deploymentServiceStatus = pgEnum("deployment_service_status", [
  "pending",
  "building",
  "starting",
  "healthy",
  "failed",
  "stopped",
]);
