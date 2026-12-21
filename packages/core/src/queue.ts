import { Queue } from "bullmq";

/**
 * BullMQ is the transport between the panel and the worker. Redis holds the
 * queue, never the truth: a deployment's state lives in Postgres and a job is
 * only the request to move it forward.
 */
export const DEPLOY_QUEUE = "deployments";
export const DATABASE_QUEUE = "databases";
export const APPLICATION_QUEUE = "applications";
export const PROJECT_QUEUE = "projects";
export const ORGANIZATION_QUEUE = "organizations";

export type DeployJob = { deploymentId: string; resume?: boolean };
export type DatabaseJob =
  | { databaseId: string; action: "provision"; organizationId?: never; backupId?: never }
  | { databaseId: string; action: "remove"; organizationId: string; backupId?: never }
  | { backupId: string; action: "backup"; databaseId?: never; organizationId?: never }
  | { backupId: string; action: "restore"; databaseId?: never; organizationId?: never }
  | { backupId: string; action: "drop-restore"; databaseId?: never; organizationId?: never };
export type ApplicationJob =
  | {
      applicationId: string;
      organizationId: string;
      action: "remove";
      /** Also destroy the application's volumes. Absent means keep them. */
      deleteData?: boolean;
      taskId?: never;
      scanId?: never;
      backupId?: never;
    }
  | {
      applicationId?: never;
      organizationId?: never;
      action: "task";
      /** The scheduled task row to run. */
      taskId: string;
      scanId?: never;
      backupId?: never;
      deleteData?: never;
    }
  | {
      applicationId?: never;
      organizationId?: never;
      action: "scan";
      /** The image scan row to run. */
      scanId: string;
      taskId?: never;
      backupId?: never;
      deleteData?: never;
    }
  | {
      applicationId?: never;
      organizationId?: never;
      action: "backup";
      /** The application backup row the job works on. */
      backupId: string;
      taskId?: never;
      scanId?: never;
      deleteData?: never;
    }
  | {
      applicationId?: never;
      organizationId?: never;
      action: "restore";
      /** The application backup row the job works on. */
      backupId: string;
      taskId?: never;
      scanId?: never;
      deleteData?: never;
    }
  | {
      applicationId?: never;
      organizationId?: never;
      action: "drill";
      /** The finished application backup row to check. */
      backupId: string;
      taskId?: never;
      scanId?: never;
      deleteData?: never;
    };
export type ProjectJob = {
  projectId: string;
  organizationId: string;
  action: "remove";
};
export type OrganizationJob = {
  organizationId: string;
  action: "remove";
};

export type RedisConnection = {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
};

/**
 * BullMQ hands its connection options to ioredis, which wants the parts of a
 * URL rather than the URL itself. Parsing it here keeps the panel and the
 * worker reading one format.
 */
export function redisConnection(redisUrl: string): RedisConnection {
  let url: URL;
  try {
    url = new URL(redisUrl);
  } catch {
    throw new Error(`REDIS_URL is not a URL: ${redisUrl}`);
  }
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error(`REDIS_URL must use redis:// or rediss://, not ${url.protocol}`);
  }

  const database = url.pathname.replace(/^\//, "");
  const connection: RedisConnection = {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
  };
  if (url.username) connection.username = decodeURIComponent(url.username);
  if (url.password) connection.password = decodeURIComponent(url.password);
  if (database) {
    const db = Number(database);
    if (!Number.isInteger(db) || db < 0)
      throw new Error(`REDIS_URL has an invalid database: ${database}`);
    connection.db = db;
  }
  if (url.protocol === "rediss:") connection.tls = {};

  return connection;
}

export function deployQueue(redisUrl: string, failFast = false): Queue<DeployJob> {
  const connection = redisConnection(redisUrl);
  return new Queue<DeployJob>(DEPLOY_QUEUE, {
    connection: failFast
      ? {
          ...connection,
          connectTimeout: 2_500,
          commandTimeout: 2_500,
          maxRetriesPerRequest: 0,
          retryStrategy: () => null,
        }
      : connection,
  });
}

/**
 * Enqueues one deployment. The job id is the deployment id, so a retried
 * request cannot queue the same deployment twice.
 */
export async function enqueueDeployment(
  redisUrl: string,
  deploymentId: string,
  options: { resume?: boolean; failFast?: boolean } = {},
): Promise<void> {
  const queue = deployQueue(redisUrl, options.failFast);
  // A resume is a second job for the same deployment, so it cannot reuse the
  // id: the original job is still in Redis, completed or not.
  const jobId = options.resume ? `${deploymentId}:resume:${Date.now()}` : deploymentId;
  try {
    await queue.add(
      "deploy",
      { deploymentId, ...(options.resume ? { resume: true } : {}) },
      { jobId, attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
    );
  } finally {
    await queue.close();
  }
}

/** Queues a managed database operation. The job id pairs the action with the
 * database, so re-requesting the same action cannot double-provision. A removal
 * carries the organization because the worker deletes the row once the
 * container and volume are gone, and that delete is organization-scoped. */
export function enqueueDatabaseJob(
  redisUrl: string,
  databaseId: string,
  action: "provision",
): Promise<void>;
export function enqueueDatabaseJob(
  redisUrl: string,
  databaseId: string,
  action: "remove",
  organizationId: string,
): Promise<void>;
export async function enqueueDatabaseJob(
  redisUrl: string,
  databaseId: string,
  action: "provision" | "remove",
  organizationId?: string,
): Promise<void> {
  if (action === "remove") {
    if (organizationId === undefined) {
      throw new Error("A database removal job needs its organization id.");
    }
    await addDatabaseJob(redisUrl, `${action}-${databaseId}`, {
      databaseId,
      action,
      organizationId,
    });
    return;
  }
  await addDatabaseJob(redisUrl, `${action}-${databaseId}`, { databaseId, action });
}

/** Queues one backup; the id pairs the job with the backup row. */
export async function enqueueBackupJob(redisUrl: string, backupId: string): Promise<void> {
  await addDatabaseJob(redisUrl, `backup-${backupId}`, { backupId, action: "backup" });
}

/**
 * Queues a restore check for one backup. The job id carries a timestamp: the
 * same dump can be restored again after a failure, and BullMQ drops a duplicate
 * id instead of running it.
 */
export async function enqueueRestoreJob(redisUrl: string, backupId: string): Promise<void> {
  await addDatabaseJob(redisUrl, `restore-${backupId}-${Date.now()}`, {
    backupId,
    action: "restore",
  });
}

/** Queues the removal of a restore database; the id carries the attempt time. */
export async function enqueueDropRestoreJob(redisUrl: string, backupId: string): Promise<void> {
  await addDatabaseJob(redisUrl, `drop-restore-${backupId}-${Date.now()}`, {
    backupId,
    action: "drop-restore",
  });
}

async function addDatabaseJob(redisUrl: string, jobId: string, data: DatabaseJob): Promise<void> {
  const queue = new Queue<DatabaseJob>(DATABASE_QUEUE, { connection: redisConnection(redisUrl) });
  try {
    await queue.add(data.action, data, {
      jobId,
      attempts: 1,
      removeOnComplete: 50,
      removeOnFail: 50,
    });
  } finally {
    await queue.close();
  }
}

/**
 * Queues the teardown of an organization from the manifest captured before
 * better-auth deleted its rows.
 */
export async function enqueueOrganizationTeardown(
  redisUrl: string,
  organizationId: string,
): Promise<void> {
  const queue = new Queue<OrganizationJob>(ORGANIZATION_QUEUE, {
    connection: redisConnection(redisUrl),
  });
  try {
    await queue.add(
      "remove",
      { organizationId, action: "remove" },
      {
        jobId: `org-teardown-${organizationId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: 50,
        // The id is fixed, so a failed job left behind would swallow the next
        // request to remove the same thing.
        removeOnFail: true,
      },
    );
  } finally {
    await queue.close();
  }
}

/**
 * Queues the removal of a project. The worker enumerates the children before
 * the cascade, so it needs the project row to still exist when it starts.
 */
export async function enqueueProjectRemoval(
  redisUrl: string,
  projectId: string,
  organizationId: string,
): Promise<void> {
  const queue = new Queue<ProjectJob>(PROJECT_QUEUE, { connection: redisConnection(redisUrl) });
  try {
    await queue.add(
      "remove",
      { projectId, organizationId, action: "remove" },
      {
        jobId: `remove-project-${projectId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: 50,
        // The id is fixed, so a failed job left behind would swallow the next
        // request to remove the same thing.
        removeOnFail: true,
      },
    );
  } finally {
    await queue.close();
  }
}

/** Queues one image vulnerability scan; the id pairs the job with the scan row. */
export async function enqueueImageScanJob(redisUrl: string, scanId: string): Promise<void> {
  const queue = new Queue<ApplicationJob>(APPLICATION_QUEUE, {
    connection: redisConnection(redisUrl),
  });
  try {
    await queue.add(
      "scan",
      { scanId, action: "scan" },
      {
        jobId: `scan-${scanId}`,
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
  } finally {
    await queue.close();
  }
}

/** Queues one run of a scheduled task; the id carries the attempt time. */
export async function enqueueApplicationTaskJob(redisUrl: string, taskId: string): Promise<void> {
  const queue = new Queue<ApplicationJob>(APPLICATION_QUEUE, {
    connection: redisConnection(redisUrl),
  });
  try {
    await queue.add(
      "task",
      { taskId, action: "task" },
      {
        jobId: `task-${taskId}-${Date.now()}`,
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
  } finally {
    await queue.close();
  }
}

/**
 * Queues a backup of an application's data folders. The id pairs the job with
 * the backup row, so a re-delivery cannot start a second copy.
 */
export async function enqueueApplicationBackupJob(
  redisUrl: string,
  backupId: string,
): Promise<void> {
  await addApplicationJob(redisUrl, `backup-application-${backupId}`, {
    backupId,
    action: "backup",
  });
}

/** Queues a restore of one application backup; the id carries the attempt time. */
export async function enqueueApplicationRestoreJob(
  redisUrl: string,
  backupId: string,
): Promise<void> {
  await addApplicationJob(redisUrl, `restore-application-${backupId}-${Date.now()}`, {
    backupId,
    action: "restore",
  });
}

/** Queues a non-destructive restore drill of a finished application backup. */
export async function enqueueApplicationDrillJob(
  redisUrl: string,
  backupId: string,
): Promise<void> {
  await addApplicationJob(redisUrl, `drill-application-${backupId}-${Date.now()}`, {
    backupId,
    action: "drill",
  });
}

async function addApplicationJob(
  redisUrl: string,
  jobId: string,
  data: ApplicationJob,
): Promise<void> {
  const queue = new Queue<ApplicationJob>(APPLICATION_QUEUE, {
    connection: redisConnection(redisUrl),
  });
  try {
    await queue.add(data.action, data, {
      jobId,
      attempts: 1,
      removeOnComplete: 50,
      removeOnFail: 50,
    });
  } finally {
    await queue.close();
  }
}

/**
 * Queues the removal of an application. The row stays until the worker has
 * stopped its containers and republished the proxy, so a retried job can still
 * find what it has to destroy. The job id pairs the action with the
 * application, which dedupes repeated DELETE requests.
 */
export async function enqueueApplicationRemoval(
  redisUrl: string,
  applicationId: string,
  organizationId: string,
  { deleteData = false }: { deleteData?: boolean } = {},
): Promise<void> {
  const queue = new Queue<ApplicationJob>(APPLICATION_QUEUE, {
    connection: redisConnection(redisUrl),
  });
  try {
    await queue.add(
      "remove",
      { applicationId, organizationId, action: "remove", deleteData },
      {
        jobId: `remove-application-${applicationId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: 50,
        // The id is fixed, so a failed job left behind would swallow the next
        // request to remove the same thing.
        removeOnFail: true,
      },
    );
  } finally {
    await queue.close();
  }
}
