import { z } from "zod";
import type { Parsed } from "./args";
import { CliError } from "./errors";
import type { McpClient, ToolOutcome } from "./mcp";
import { renderJson, table } from "./render";

const unreadable = "The panel sent an answer this CLI does not understand.";

type Failed = Extract<ToolOutcome, { ok: false }>;
type Success = Extract<ToolOutcome, { ok: true }>;

export function fail(outcome: Failed): never {
  switch (outcome.kind) {
    case "refused":
    case "unavailable":
      throw new CliError(outcome.message);
    case "unauthorized":
      throw new CliError(outcome.message, "Create a key in the panel under Access keys.");
    case "tool-missing":
      throw new CliError(
        "This access key cannot deploy or roll back.",
        'Create a key with "Can deploy and roll back" ticked in the panel under Access keys.',
      );
  }
}

async function call(
  client: McpClient,
  name: string,
  args: Record<string, unknown>,
): Promise<Success> {
  const outcome = await client.callTool(name, args);
  if (!outcome.ok) fail(outcome);
  return outcome;
}

function parseData<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new CliError(unreadable);
  return parsed.data;
}

const namedSchema = z.object({ id: z.string(), name: z.string() });
const namedListSchema = z.array(namedSchema);

const attemptSchema = z.object({ status: z.string() }).nullable().optional();

const applicationListSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    project: z.string().optional(),
    environment: z.string().optional(),
    lastDeployment: attemptSchema,
    runningDeployment: attemptSchema,
  }),
);

const domainSchema = z.object({
  hostname: z.string(),
  status: z.string(),
  problem: z.string().nullable().optional(),
  certificateExpiresAt: z.string().nullable().optional(),
});

const variableSchema = z.object({ name: z.string() });

const deploymentAttemptSchema = z.object({
  id: z.string(),
  status: z.string(),
  createdAt: z.string().optional(),
});

const applicationDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  project: z.string(),
  environment: z.string(),
  kind: z.string(),
  source: z.string(),
  server: z.string(),
  domains: z.array(domainSchema).optional(),
  variables: z.array(variableSchema).optional(),
  latestDeployments: z.array(deploymentAttemptSchema).optional(),
});

const deploymentSummarySchema = z.object({
  id: z.string(),
  application: z.string(),
  status: z.string(),
  server: z.string().optional(),
  createdAt: z.string().optional(),
  error: z.string().nullable().optional(),
});

const deploymentListSchema = z.array(deploymentSummarySchema);

const serviceSchema = z.object({
  service: z.string(),
  status: z.string(),
  error: z.string().nullable().optional(),
});

const deploymentDetailSchema = z.object({
  id: z.string(),
  application: z.string(),
  applicationId: z.string(),
  status: z.string(),
  error: z.string().nullable().optional(),
  server: z.string().optional(),
  commit: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  services: z.array(serviceSchema).optional(),
});

const domainListSchema = z.array(
  z.object({
    hostname: z.string(),
    application: z.string().optional(),
    status: z.string(),
    problem: z.string().nullable().optional(),
    certificateExpiresAt: z.string().nullable().optional(),
  }),
);

const databaseListSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    engine: z.string().optional(),
    status: z.string().optional(),
    backupEveryHours: z.number().nullable().optional(),
    backupsKeptForDays: z.number().nullable().optional(),
    latestBackup: z.object({ status: z.string() }).nullable().optional(),
  }),
);

const backupSchema = z.object({
  id: z.string(),
  status: z.string(),
  destination: z.string().optional(),
  sizeBytes: z.number().nullable().optional(),
  verifiedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  error: z.string().nullable().optional(),
});

const backupListSchema = z.array(backupSchema);

const applicationBackupSchema = z.object({
  id: z.string(),
  applicationId: z.string(),
  status: z.string(),
  destination: z.string().optional(),
  sizeBytes: z.number().nullable().optional(),
  verifiedAt: z.string().nullable().optional(),
  restoreState: z.string().nullable().optional(),
  restoredAt: z.string().nullable().optional(),
  restoreNote: z.string().nullable().optional(),
  drillState: z.string().nullable().optional(),
  drilledAt: z.string().nullable().optional(),
  drillNote: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  createdAt: z.string(),
});

const applicationBackupListSchema = z.array(applicationBackupSchema);

const queuedSchema = z.object({
  deployment: z.string(),
  status: z.string(),
  next: z.string().nullable().optional(),
});

const restoreBackupSchema = z.object({
  id: z.string(),
  restoreState: z.string(),
  next: z.string().nullable().optional(),
});

const drillBackupSchema = z.object({
  id: z.string(),
  drillState: z.string(),
  next: z.string().nullable().optional(),
});

export async function resolveApplicationId(
  client: McpClient,
  target: string,
): Promise<{ id: string; name: string }> {
  const outcome = await call(client, "list_applications", {});
  const applications = parseData(namedListSchema, outcome.data);
  const found =
    applications.find((application) => application.id === target) ??
    applications.find((application) => application.name.toLowerCase() === target.toLowerCase());
  if (!found) {
    throw new CliError(`There is no application called "${target}".`, "Run: enerthya-host apps");
  }
  return found;
}

export async function resolveDatabaseId(client: McpClient, target: string): Promise<string> {
  const outcome = await call(client, "list_databases", {});
  const databases = parseData(namedListSchema, outcome.data);
  const found =
    databases.find((database) => database.id === target) ??
    databases.find((database) => database.name.toLowerCase() === target.toLowerCase());
  if (!found) {
    throw new CliError(`There is no database called "${target}".`, "Run: enerthya-host databases");
  }
  return found.id;
}

async function apps(parsed: Extract<Parsed, { name: "apps" }>, client: McpClient): Promise<string> {
  const outcome = await call(client, "list_applications", {});
  const applications = parseData(applicationListSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  if (applications.length === 0) return "No applications.";
  return table(
    ["ID", "NAME", "PROJECT", "ENVIRONMENT", "LAST DEPLOYMENT", "RUNNING"],
    applications.map((application) => [
      application.id,
      application.name,
      application.project ?? "",
      application.environment ?? "",
      application.lastDeployment?.status ?? "never",
      application.runningDeployment?.status ?? "no",
    ]),
  );
}

async function app(parsed: Extract<Parsed, { name: "app" }>, client: McpClient): Promise<string> {
  const application = await resolveApplicationId(client, parsed.target);
  const outcome = await call(client, "get_application", { application_id: application.id });
  const data = parseData(applicationDetailSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);

  const domains = data.domains ?? [];
  const variables = data.variables ?? [];
  const deployments = data.latestDeployments ?? [];
  const lines: string[] = [
    `Name: ${data.name}`,
    `Project: ${data.project} (${data.environment})`,
    `Kind: ${data.kind}`,
    `Source: ${data.source}`,
    `Server: ${data.server}`,
    "",
    "Domains",
  ];
  if (domains.length === 0) {
    lines.push("No domains.");
  } else {
    lines.push(
      table(
        ["HOSTNAME", "STATUS", "PROBLEM", "CERTIFICATE EXPIRES"],
        domains.map((domain) => [
          domain.hostname,
          domain.status,
          domain.problem ?? "",
          domain.certificateExpiresAt ?? "",
        ]),
      ),
    );
  }
  lines.push("", "Variables (names only)");
  lines.push(
    variables.length === 0
      ? "No variables."
      : variables.map((variable) => variable.name).join(", "),
  );
  lines.push("", "Latest deployments");
  if (deployments.length === 0) {
    lines.push("No deployments.");
  } else {
    lines.push(
      table(
        ["ID", "STATUS", "CREATED"],
        deployments.map((deployment) => [
          deployment.id,
          deployment.status,
          deployment.createdAt ?? "",
        ]),
      ),
    );
  }
  return lines.join("\n");
}

async function deployments(
  parsed: Extract<Parsed, { name: "deployments" }>,
  client: McpClient,
): Promise<string> {
  const args: Record<string, unknown> = {};
  if (parsed.app !== undefined) {
    const application = await resolveApplicationId(client, parsed.app);
    args.application_id = application.id;
  }
  if (parsed.status !== undefined) args.status = parsed.status;
  if (parsed.limit !== undefined) args.limit = parsed.limit;
  const outcome = await call(client, "list_deployments", args);
  const list = parseData(deploymentListSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  if (list.length === 0) return "No deployments.";
  return table(
    ["ID", "APP", "STATUS", "SERVER", "CREATED", "ERROR"],
    list.map((deployment) => [
      deployment.id,
      deployment.application,
      deployment.status,
      deployment.server ?? "",
      deployment.createdAt ?? "",
      deployment.error ?? "",
    ]),
  );
}

async function deployment(
  parsed: Extract<Parsed, { name: "deployment" }>,
  client: McpClient,
): Promise<string> {
  const args: Record<string, unknown> = { deployment_id: parsed.id };
  if (parsed.lines !== undefined) args.log_lines = parsed.lines;
  const outcome = await call(client, "get_deployment", args);
  const data = parseData(deploymentDetailSchema, outcome.data);
  const log = outcome.texts[1] ?? null;
  if (parsed.json) {
    return renderJson({ ...(outcome.data as Record<string, unknown>), log });
  }

  const services = data.services ?? [];
  const lines: string[] = [
    `ID: ${data.id}`,
    `Application: ${data.application} (${data.applicationId})`,
    `Status: ${data.status}`,
    `Error: ${data.error ?? "-"}`,
    `Server: ${data.server ?? ""}`,
    `Commit: ${data.commit ?? "-"}`,
    `Created: ${data.createdAt ?? ""}`,
    `Started: ${data.startedAt ?? "-"}`,
    `Finished: ${data.finishedAt ?? "-"}`,
    "",
    "Services",
  ];
  if (services.length === 0) {
    lines.push("No services.");
  } else {
    lines.push(
      table(
        ["SERVICE", "STATUS", "ERROR"],
        services.map((service) => [service.service, service.status, service.error ?? ""]),
      ),
    );
  }
  lines.push("", "Log", log ?? "This deployment wrote no log.");
  return lines.join("\n");
}

async function logs(parsed: Extract<Parsed, { name: "logs" }>, client: McpClient): Promise<string> {
  const application = await resolveApplicationId(client, parsed.target);
  const args: Record<string, unknown> = { application_id: application.id };
  if (parsed.lines !== undefined) args.lines = parsed.lines;
  const outcome = await call(client, "read_application_output", args);
  const text = outcome.texts[0] ?? "";
  if (parsed.json) return renderJson({ text });
  return text;
}

async function domains(
  parsed: Extract<Parsed, { name: "domains" }>,
  client: McpClient,
): Promise<string> {
  const outcome = await call(client, "list_domains", {});
  const list = parseData(domainListSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  if (list.length === 0) return "No domains.";
  return table(
    ["HOSTNAME", "APPLICATION", "STATUS", "PROBLEM", "CERTIFICATE EXPIRES"],
    list.map((domain) => [
      domain.hostname,
      domain.application ?? "",
      domain.status,
      domain.problem ?? "",
      domain.certificateExpiresAt ?? "",
    ]),
  );
}

async function databases(
  parsed: Extract<Parsed, { name: "databases" }>,
  client: McpClient,
): Promise<string> {
  const outcome = await call(client, "list_databases", {});
  const list = parseData(databaseListSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  if (list.length === 0) return "No databases.";
  return table(
    ["ID", "NAME", "ENGINE", "STATUS", "BACKUP EVERY (H)", "KEPT (DAYS)", "LATEST BACKUP"],
    list.map((database) => [
      database.id,
      database.name,
      database.engine ?? "",
      database.status ?? "",
      String(database.backupEveryHours ?? ""),
      String(database.backupsKeptForDays ?? ""),
      database.latestBackup?.status ?? "none",
    ]),
  );
}

async function backups(
  parsed: Extract<Parsed, { name: "backups" }>,
  client: McpClient,
): Promise<string> {
  const databaseId = await resolveDatabaseId(client, parsed.target);
  const args: Record<string, unknown> = { database_id: databaseId };
  if (parsed.limit !== undefined) args.limit = parsed.limit;
  const outcome = await call(client, "list_backups", args);
  const list = parseData(backupListSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  if (list.length === 0) return "No backups.";
  return table(
    ["ID", "STATUS", "DESTINATION", "SIZE (BYTES)", "VERIFIED", "CREATED", "ERROR"],
    list.map((backup) => [
      backup.id,
      backup.status,
      backup.destination ?? "",
      String(backup.sizeBytes ?? ""),
      backup.verifiedAt ?? "",
      backup.createdAt ?? "",
      backup.error ?? "",
    ]),
  );
}

async function appBackups(
  parsed: Extract<Parsed, { name: "app-backups" }>,
  client: McpClient,
): Promise<string> {
  const application = await resolveApplicationId(client, parsed.target);
  const args: Record<string, unknown> = { application_id: application.id };
  if (parsed.limit !== undefined) args.limit = parsed.limit;
  const outcome = await call(client, "list_application_backups", args);
  const list = parseData(applicationBackupListSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  if (list.length === 0) return `No backups for ${application.name}.`;
  return table(
    ["ID", "STATUS", "SIZE (BYTES)", "VERIFIED", "CREATED", "ERROR"],
    list.map((backup) => [
      backup.id,
      backup.status,
      String(backup.sizeBytes ?? ""),
      backup.verifiedAt ?? "",
      backup.createdAt,
      backup.error ?? "",
    ]),
  );
}

async function queue(
  tool: "deploy_application" | "roll_back_application",
  parsed: { target: string; json: boolean },
  client: McpClient,
): Promise<string> {
  const application = await resolveApplicationId(client, parsed.target);
  const outcome = await call(client, tool, { application_id: application.id });
  const data = parseData(queuedSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  const lines = [`Deployment ${data.deployment} queued.`];
  if (data.next) lines.push("", data.next);
  return lines.join("\n");
}

async function restoreBackup(
  parsed: Extract<Parsed, { name: "restore-backup" }>,
  client: McpClient,
): Promise<string> {
  if (!parsed.confirm) {
    throw new CliError(
      "Refusing to queue a restore. Re-run with --confirm after checking the backup and its data folders.",
      "Run: enerthya-host restore-backup <backup-id> --confirm",
    );
  }
  const outcome = await call(client, "restore_application_backup", {
    backup_id: parsed.backup,
    confirm: true,
  });
  const data = parseData(restoreBackupSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  return [`Restore ${data.id} queued.`, "", data.next ?? ""]
    .filter((line) => line !== "")
    .join("\n");
}

async function drillBackup(
  parsed: Extract<Parsed, { name: "drill-backup" }>,
  client: McpClient,
): Promise<string> {
  const outcome = await call(client, "drill_application_backup", {
    backup_id: parsed.backup,
  });
  const data = parseData(drillBackupSchema, outcome.data);
  if (parsed.json) return renderJson(outcome.data);
  return [`Drill ${data.id} queued.`, "", data.next ?? ""]
    .filter((line) => line !== "")
    .join("\n");
}

export async function execute(
  parsed: Exclude<Parsed, { name: "help" } | { name: "connect" } | { name: "login" }>,
  client: McpClient,
): Promise<string> {
  switch (parsed.name) {
    case "apps":
      return apps(parsed, client);
    case "app":
      return app(parsed, client);
    case "deployments":
      return deployments(parsed, client);
    case "deployment":
      return deployment(parsed, client);
    case "logs":
      return logs(parsed, client);
    case "domains":
      return domains(parsed, client);
    case "databases":
      return databases(parsed, client);
    case "backups":
      return backups(parsed, client);
    case "app-backups":
      return appBackups(parsed, client);
    case "restore-backup":
      return restoreBackup(parsed, client);
    case "drill-backup":
      return drillBackup(parsed, client);
    case "deploy":
      return queue("deploy_application", parsed, client);
    case "rollback":
      return queue("roll_back_application", parsed, client);
  }
}
