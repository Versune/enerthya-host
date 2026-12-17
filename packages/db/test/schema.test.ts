import { getTableColumns, getTableName, isTable } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "../src/schema";

const EXPECTED_TABLES = [
  "access_key",
  "account",
  "application",
  "application_backup",
  "application_metric",
  "application_task",
  "backup",
  "cli_login_code",
  "database",
  "deployment",
  "deployment_attempt",
  "deployment_service",
  "deployment_step",
  "domain",
  "environment",
  "environment_variable",
  "host_metric",
  "image_scan",
  "invitation",
  "member",
  "notification_channel",
  "organization",
  "organization_teardown",
  "panel_backup",
  "project",
  "runtime_log",
  "runtime_log_cursor",
  "sent_notice",
  "server",
  "server_metric",
  "session",
  "storage_provider",
  "two_factor",
  "user",
  "verification",
];

function tables(): PgTable[] {
  // The barrel also exports enums and relations; only tables answer isTable.
  return Object.values(schema).filter((value) => isTable(value)) as PgTable[];
}

/** Measurements: the minute is the identity, and what stops a second writer. */
const KEYED_BY_TIME = ["application_metric", "host_metric", "server_metric"];
/** A cursor is one row per container, so the container id is its identity. */
const KEYED_BY_CONTAINER = ["runtime_log_cursor"];

describe("schema", () => {
  it("defines every table the product needs, and no orphans", () => {
    const names = tables()
      .map((table) => getTableName(table))
      .sort();
    expect(names).toEqual(EXPECTED_TABLES);
  });

  it("gives every table an id primary key, except measurements", () => {
    for (const table of tables()) {
      const name = getTableName(table);
      if (KEYED_BY_TIME.includes(name)) continue;
      const columns = getTableColumns(table);
      if (KEYED_BY_CONTAINER.includes(name)) {
        expect(columns.containerId.primary, name).toBe(true);
        continue;
      }
      expect(columns.id, name).toBeDefined();
      expect(columns.id.primary, name).toBe(true);
    }
  });

  it("stores every secret column encrypted, never as plaintext", () => {
    const secretColumns = tables().flatMap((table) =>
      Object.values(getTableColumns(table))
        .filter((column) => column.name.endsWith("_encrypted"))
        .map((column) => `${getTableName(table)}.${column.name}`),
    );

    expect(secretColumns).toEqual(
      expect.arrayContaining([
        "application.deploy_key_encrypted",
        "application.registry_token_encrypted",
        "application.webhook_secret_encrypted",
        "database.credentials_encrypted",
        "environment_variable.value_encrypted",
        "notification_channel.config_encrypted",
        "server.private_key_encrypted",
      ]),
    );

    // better-auth keeps the password hash on the account row, never on the user.
    const userColumns = Object.values(getTableColumns(schema.users)).map((column) => column.name);
    expect(userColumns).not.toContain("password");
  });

  it("keeps roles and deployment states to the values the product branches on", () => {
    expect(schema.memberRole.enumValues).toEqual(["owner", "admin", "member"]);
    expect(schema.deploymentStatus.enumValues).toEqual([
      "queued",
      "building",
      "deploying",
      "healthcheck",
      "running",
      "failed",
      "cancelled",
      "rolled_back",
    ]);
    expect(schema.deploymentServiceStatus.enumValues).toEqual([
      "pending",
      "building",
      "starting",
      "healthy",
      "failed",
      "stopped",
    ]);
  });

  it("names a Compose service once per deployment and drops it with the deployment", () => {
    const config = getTableConfig(schema.deploymentServices);
    const columns = getTableColumns(schema.deploymentServices);

    expect(columns.service.notNull).toBe(true);
    expect(columns.status.notNull).toBe(true);
    expect(columns.status.default).toBe("pending");
    expect(columns.containerId.notNull).toBe(false);
    expect(columns.healthcheckUrl.notNull).toBe(false);
    expect(columns.error.notNull).toBe(false);
    expect(columns.startedAt.getSQLType()).toBe("timestamp with time zone");
    expect(columns.finishedAt.getSQLType()).toBe("timestamp with time zone");

    const [key] = config.indexes;
    expect(key?.config.unique).toBe(true);
    expect(key?.config.columns.map((column) => (column as { name?: string }).name)).toEqual([
      "deployment_id",
      "service",
    ]);

    const [foreignKey] = config.foreignKeys;
    expect(foreignKey?.onDelete).toBe("cascade");
    expect(foreignKey?.reference().foreignTable).toBe(schema.deployments);
    expect(foreignKey?.reference().columns.map((column) => column.name)).toEqual(["deployment_id"]);
  });

  it("accepts a Compose stack as an application kind", () => {
    expect(schema.applicationKind.enumValues).toEqual(["web", "service", "compose"]);
  });
});
