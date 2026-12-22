import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  describeApplicationBackup,
  folderMismatch,
  foldersMatch,
  manifestEntry,
  manifestHash,
  parseManifest,
} from "@enerthya/core/application-backup";
import { decryptBackup, decryptSecret, encryptBackup } from "@enerthya/core/crypto";
import { dataVolumeName } from "@enerthya/core/data-paths";
import { registryServerAddress } from "@enerthya/core/registry";
import {
  createAndStart,
  ensureVolume,
  execCapture,
  imageExists,
  inspectVolume,
  listApplicationContainers,
  pullImage,
  type RuntimeConnection,
  removeNetwork,
  removeVolume,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { deleteObject, getObject, putObject } from "@enerthya/core/s3";
import {
  type ApplicationBackupFolder,
  type ApplicationBackupJobRow,
  applicationHasActiveDeployment,
  claimApplicationBackupDrill,
  type Database,
  getDb,
  selectApplicationBackupFiles,
  selectApplicationBackupJob,
  selectApplicationServers,
  selectCrossHostDrillCandidate,
  selectEncryptedEnvVars,
  updateApplicationBackup,
} from "@enerthya/db";
import tar from "tar-fs";
import { drillEnvironmentDatabases } from "./application-db-drill";
import { logger } from "./log";
import {
  notifyApplicationBackupDrillFailure,
  notifyApplicationBackupDrillRecovery,
  notifyApplicationBackupFailure,
  notifyApplicationBackupRecovery,
} from "./notify";
import { connectServerById } from "./server-runtime";
import { resolveS3Config } from "./storage-provider";

const BACKUP_DIR = process.env.ENERTHYA_BACKUP_DIR ?? "/data/enerthya/backups";
const HELPER_IMAGE = "alpine:3.20";

/** Static helpers uploaded into throwaway containers; folders arrive as arguments. */
const SCRIPTS: Record<string, string> = {
  "manifest.sh": 'cd "$1" || exit 1\nfind . -type f -exec sha256sum {} \\;\n',
  "wipe.sh": [
    'for target in "$@"; do',
    '  for entry in "$target"/* "$target"/.[!.]* "$target"/..?*; do',
    '    [ -e "$entry" ] || [ -L "$entry" ] || continue',
    '    rm -rf "$entry"',
    "  done",
    "done",
    "",
  ].join("\n"),
};

type FolderPlan = { path: string; volume: string };
type LocalFolder = { entries: string[]; files: number; bytes: number };

/**
 * Takes ownership of a backup by moving it from `scheduled` to `running`. The
 * check is the WHERE clause, so a re-delivered job cannot overwrite the owner.
 */
async function claimBackup(db: Database, backupId: string): Promise<boolean> {
  const claimed = await db.$client`
    update "application_backup"
    set status = 'running', started_at = now()
    where id = ${backupId} and status = 'scheduled'
    returning id
  `;
  return claimed.length > 0;
}

/** Only plain files and directories come out of a tenant archive. */
function safeExtract(name: string, header: { type?: string } | undefined): boolean {
  if (header?.type !== "file" && header?.type !== "directory") return true;
  return name.split("/").includes("..");
}

async function ensureHelperImage(runtime: RuntimeConnection): Promise<void> {
  if (!(await imageExists(runtime.client, HELPER_IMAGE))) {
    await pullImage(runtime.client, HELPER_IMAGE);
  }
}

async function stageFiles(entries: Record<string, Buffer | string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "enerthya-app-backup-"));
  for (const [name, body] of Object.entries(entries)) {
    await writeFile(join(dir, name), body);
  }
  return dir;
}

async function uploadStaged(
  runtime: RuntimeConnection,
  containerId: string,
  dir: string,
  names: string[],
): Promise<void> {
  const archive = tar.pack(dir, { entries: names });
  await runtime.client.getContainer(containerId).putArchive(archive, { path: "/tmp" });
}

/** Starts an alpine helper with the folders mounted and keeps it idle for execs. */
async function startHelper(
  runtime: RuntimeConnection,
  options: {
    name: string;
    backupId: string;
    volumes: { source: string; target: string }[];
  },
): Promise<string> {
  const { id } = await createAndStart(runtime.client, {
    name: `enerthya-helper-${options.name}-${options.backupId.slice(0, 8)}`,
    image: HELPER_IMAGE,
    containerPort: 1,
    publishPort: false,
    restartPolicy: "no",
    memoryMb: 256,
    nanoCpus: 250_000_000,
    pidsLimit: 128,
    labels: { "enerthya.managed": "true", "enerthya.verification": options.backupId },
    volumes: options.volumes,
    command: ["sleep", "3600"],
  });
  return id;
}

/** Pulls `/tmp/backup.tar` out of a helper container as a Buffer. */
async function downloadArchive(
  runtime: RuntimeConnection,
  containerId: string,
  remotePath: string,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "enerthya-archive-"));
  try {
    const stream = await runtime.client.getContainer(containerId).getArchive({ path: remotePath });
    await pipeline(stream, tar.extract(dir, { ignore: safeExtract }));
    return await readFile(join(dir, basename(remotePath)));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Hashes every regular file under one folder, relative to that folder. */
async function localManifest(root: string): Promise<LocalFolder> {
  const entries: string[] = [];
  let bytes = 0;

  async function walk(directory: string, prefix: string): Promise<void> {
    const items = await readdir(directory, { withFileTypes: true });
    for (const item of items) {
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      const full = join(directory, item.name);
      if (item.isDirectory()) {
        await walk(full, rel);
      } else if (item.isFile()) {
        const data = await readFile(full);
        bytes += data.length;
        entries.push(manifestEntry(createHash("sha256").update(data).digest("hex"), rel));
      }
    }
  }

  await walk(root, "");
  return { entries: entries.sort(), files: entries.length, bytes };
}

/**
 * Hashes the archive locally without trusting the container: extracts it into
 * a temporary directory (plain files only) and walks each captured folder.
 */
async function inspectArchive(
  archive: Buffer,
  folders: FolderPlan[],
): Promise<Map<string, LocalFolder>> {
  const dir = await mkdtemp(join(tmpdir(), "enerthya-inspect-"));
  try {
    const file = join(dir, "archive.tar");
    await writeFile(file, archive);
    const extracted = join(dir, "tree");
    await pipeline(createReadStream(file), tar.extract(extracted, { ignore: safeExtract }));
    const result = new Map<string, LocalFolder>();
    for (const folder of folders) {
      const root = join(extracted, folder.path.slice(1));
      try {
        result.set(folder.path, await localManifest(root));
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "ENOENT" || code === "ENOTDIR") {
          throw new Error(`The archive does not contain the data folder ${folder.path}.`);
        }
        throw error;
      }
    }
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** One digest per captured folder, computed inside the container. */
async function containerManifests(
  runtime: RuntimeConnection,
  containerId: string,
  folders: FolderPlan[],
): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const folder of folders) {
    const result = await execCapture(runtime.client, containerId, [
      "sh",
      "/tmp/manifest.sh",
      folder.path,
    ]);
    if (result.code !== 0) {
      throw new Error(`Listing ${folder.path} failed: ${result.output.toString().slice(-300)}`);
    }
    digests[folder.path] = manifestHash(parseManifest(result.output.toString()));
  }
  return digests;
}

/**
 * Restores the archive into throwaway volumes and compares every folder's
 * content digest. A file that cannot be read back is not a backup.
 */
type DrillVolume = { source: string; target: string };

/** Volumes a drill restores into, named per backup so two runs cannot collide. */
export function drillVolumes(backupId: string, folders: ApplicationBackupFolder[]): DrillVolume[] {
  return folders.map((folder, index) => ({
    source: `enerthya-verify-${backupId.slice(0, 8)}-${index}`,
    target: folder.path,
  }));
}

/**
 * Restores the archive into the given volumes and compares every folder with
 * the backup's manifest. The volumes stay in place so the caller can run the
 * application against them; the caller removes them.
 */
async function restoreIntoVolumes(
  runtime: RuntimeConnection,
  backupId: string,
  archive: Buffer,
  expected: ApplicationBackupFolder[],
  volumes: DrillVolume[],
): Promise<void> {
  let helperId: string | null = null;
  let stageDir: string | null = null;
  try {
    for (const volume of volumes) {
      await ensureVolume(runtime.client, volume.source, { "enerthya.verification": backupId });
    }
    stageDir = await stageFiles({ ...SCRIPTS, "archive.tar": archive });
    helperId = await startHelper(runtime, {
      name: "verify",
      backupId,
      volumes: volumes.map((volume) => ({ source: volume.source, target: volume.target })),
    });
    await uploadStaged(runtime, helperId, stageDir, [...Object.keys(SCRIPTS), "archive.tar"]);

    const extracted = await execCapture(runtime.client, helperId, [
      "tar",
      "-xf",
      "/tmp/archive.tar",
      "-C",
      "/",
    ]);
    if (extracted.code !== 0) {
      throw new Error(
        `Restoring the archive into the verification container failed: ${extracted.output
          .toString()
          .slice(-300)}`,
      );
    }

    const digests = await containerManifests(runtime, helperId, expected);
    const mismatch = folderMismatch(expected, digests);
    if (mismatch) throw new Error(`Restore verification failed: ${mismatch}.`);
  } finally {
    if (helperId) await stopAndRemove(runtime.client, helperId).catch(() => undefined);
    if (stageDir) await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Folder-only drill: restores into throwaway volumes and removes them again. */
async function verifyArchive(
  runtime: RuntimeConnection,
  backupId: string,
  archive: Buffer,
  expected: ApplicationBackupFolder[],
): Promise<void> {
  const volumes = drillVolumes(backupId, expected);
  try {
    await restoreIntoVolumes(runtime, backupId, archive, expected, volumes);
  } finally {
    for (const volume of volumes) {
      await removeVolume(runtime.client, volume.source).catch(() => undefined);
    }
  }
}

/** Why the application cannot be started against the restored volumes. */
function whyNotRecreated(backup: ApplicationBackupJobRow): string {
  if (!backup.dockerImage) return "the application has no image";
  if (backup.volumes?.length) return "the application has host bind mounts";
  return "it has no image to recreate";
}

function canRecreateContainers(backup: ApplicationBackupJobRow): boolean {
  return Boolean(backup.dockerImage) && !backup.volumes?.length;
}

/** The container came up but the application cannot run without something else. */
class ExternalDependencyError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "ExternalDependencyError";
  }
}

/**
 * Signs that the app exited because it cannot reach something the backup never
 * took (a database, a queue, another host), not that the backup or the image
 * is wrong. Those are reported as "not started", never as a failed drill.
 */
const DEPENDENCY_SIGNS = [
  /ECONNREFUSED/i,
  /getaddrinfo ENOTFOUND/i,
  /connect\s+ECONNREFUSED/i,
  /could not connect/i,
  /failed to connect/i,
  /connection timed out/i,
  /dial tcp.*connect: connection refused/i,
];

function externalDependencyReason(logs: string): string | null {
  for (const line of logs.split("\n")) {
    if (DEPENDENCY_SIGNS.some((pattern) => pattern.test(line))) return line.trim().slice(0, 300);
  }
  return null;
}

/**
 * Starts the application on the restored volumes with its image, registry
 * credentials and runtime env vars, and waits until every container stays
 * running. That is the difference between "the files are there" and "the
 * application runs from this backup". Containers and volumes are removed by
 * the caller.
 */
async function recreateContainers(
  runtime: RuntimeConnection,
  db: Database,
  backup: ApplicationBackupJobRow,
  volumes: DrillVolume[],
  network?: string,
): Promise<string> {
  if (!backup.dockerImage) throw new Error(whyNotRecreated(backup));
  const image = backup.dockerImage;

  const env = (await selectEncryptedEnvVars(db, backup.applicationId)).map(
    (row) => `${row.key}=${decryptSecret(row.valueEncrypted)}`,
  );
  const auth =
    backup.registryUsername && backup.registryTokenEncrypted
      ? {
          username: backup.registryUsername,
          password: decryptSecret(backup.registryTokenEncrypted),
          serveraddress: registryServerAddress(image),
        }
      : undefined;

  await pullImage(runtime.client, image, auth);

  const containers: string[] = [];
  const replicas = Math.max(1, backup.replicas ?? 1);
  try {
    for (let index = 0; index < replicas; index += 1) {
      const created = await runtime.client.createContainer({
        name: `enerthya-drill-${backup.id.slice(0, 8)}-${index}`,
        Image: image,
        Env: env,
        Volumes: Object.fromEntries(volumes.map((volume) => [volume.source, {}])),
        HostConfig: {
          Binds: volumes.map((volume) => `${volume.source}:${volume.target}`),
          // The drill network carries the restored databases, so the app
          // resolves them by their production names without an env rewrite.
          ...(network ? { NetworkMode: network } : {}),
        },
      });
      containers.push(created.id);
      await runtime.client.getContainer(created.id).start();
    }

    // The container must come up and not die immediately; whether it later
    // needs an external database is not this drill's business.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const inspected = await Promise.all(
        containers.map(async (id) => ({
          id,
          info: await runtime.client.getContainer(id).inspect(),
        })),
      );
      const exited = inspected.find(
        ({ info }) => info.State.Status !== "running" || info.State.ExitCode !== 0,
      );
      if (exited) {
        const logs = await runtime.client
          .getContainer(exited.id)
          .logs({ stdout: true, stderr: true, tail: 50 })
          .catch(() => Buffer.alloc(0));
        const text = logs.toString().slice(-500).trim();
        const reason = externalDependencyReason(text);
        if (reason) throw new ExternalDependencyError(reason);
        throw new Error(`The recreated container exited: ${text}`);
      }
      if (inspected.every(({ info }) => info.State.Running && !info.State.Restarting)) {
        return `${inspected.length} container(s) running`;
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    throw new Error("The recreated containers did not all start in 30 seconds.");
  } finally {
    for (const id of containers) {
      await runtime.client
        .getContainer(id)
        .stop({ t: 5 })
        .catch(() => undefined);
      await runtime.client
        .getContainer(id)
        .remove({ force: true })
        .catch(() => undefined);
    }
  }
}

/** The folder plan of an application, derived from its data folders. */
function folderPlan(applicationId: string, dataPaths: string[]): FolderPlan[] {
  return dataPaths.map((path) => ({
    path,
    volume: dataVolumeName(applicationId, path),
  }));
}

/**
 * Copies every data folder of an application into one tar archive and then
 * **restores it into throwaway volumes**, comparing the content digest of each
 * folder. A written archive is not a backup; one that came back file for file is.
 */
export async function runApplicationBackup(backupId: string): Promise<void> {
  const db = getDb();
  const backup = await selectApplicationBackupJob(db, backupId);
  if (!backup) return;

  if (!(await claimBackup(db, backupId))) {
    logger.info(
      { backupId },
      "application backup is already running or finished; leaving it alone",
    );
    return;
  }

  let runtime: RuntimeConnection | null = null;
  let archivePath: string | null = null;
  let uploadedObject: {
    config: NonNullable<Awaited<ReturnType<typeof resolveS3Config>>>;
    key: string;
  } | null = null;

  try {
    const dataPaths = backup.dataPaths ?? [];
    if (dataPaths.length === 0) {
      throw new Error("This application has no data folders to back up.");
    }
    const plan = folderPlan(backup.applicationId, dataPaths);

    runtime = await connectServerById(backup.serverId);
    await ensureHelperImage(runtime);

    for (const folder of plan) {
      const volume = await inspectVolume(runtime.client, folder.volume);
      if (!volume) {
        throw new Error(
          `The data folder ${folder.path} has no volume yet; deploy the application first.`,
        );
      }
    }

    let helperId: string | null = null;
    let stageDir: string | null = null;
    try {
      stageDir = await stageFiles({ ...SCRIPTS });
      helperId = await startHelper(runtime, {
        name: "backup",
        backupId,
        volumes: plan.map((folder) => ({ source: folder.volume, target: folder.path })),
      });
      await uploadStaged(runtime, helperId, stageDir, Object.keys(SCRIPTS));
      const tarred = await execCapture(runtime.client, helperId, [
        "tar",
        "-cf",
        "/tmp/backup.tar",
        "-C",
        "/",
        ...plan.map((folder) => folder.path.slice(1)),
      ]);
      if (tarred.code !== 0) {
        throw new Error(`tar failed: ${tarred.output.toString().slice(-300)}`);
      }
      const archive = await downloadArchive(runtime, helperId, "/tmp/backup.tar");

      const inspected = await inspectArchive(archive, plan);
      const folders: ApplicationBackupFolder[] = plan.map((folder) => {
        const local = inspected.get(folder.path);
        if (!local) throw new Error(`The archive does not contain ${folder.path}.`);
        return {
          path: folder.path,
          volume: folder.volume,
          files: local.files,
          bytes: local.bytes,
          manifestHash: manifestHash(local.entries),
        };
      });

      await verifyArchive(runtime, backupId, archive, folders);

      // Seal the archive before it touches disk or the bucket. The row records
      // the hash of the sealed bytes, which is what a restore reads back.
      const sealed = encryptBackup(archive);
      const storedChecksum = createHash("sha256").update(sealed).digest("hex");
      await mkdir(BACKUP_DIR, { recursive: true });
      archivePath = join(BACKUP_DIR, `${backupId}.tar`);
      await writeFile(archivePath, sealed);

      const s3 = await resolveS3Config(db, backup.organizationId);
      let storagePath = archivePath;
      let destination: "local" | "s3" = "local";
      if (s3) {
        const key = `backups/application-${backup.applicationId}/${backupId}.tar`;
        await putObject(s3, key, sealed);
        uploadedObject = { config: s3, key };
        storagePath = `s3://${s3.bucket}/${key}`;
        destination = "s3";
        await rm(archivePath, { force: true }).catch(() => undefined);
        archivePath = null;
      }

      await updateApplicationBackup(db, backupId, {
        status: "succeeded",
        destination,
        storagePath,
        sizeBytes: sealed.length,
        folders,
        verifiedAt: new Date(),
        finishedAt: new Date(),
        error: `sha256 ${storedChecksum}; ${describeApplicationBackup(folders)}`,
      });
      // The database row now owns the remote object. Do not delete it if a
      // later notification fails.
      uploadedObject = null;
      await notifyApplicationBackupRecovery(backup.applicationId);
    } finally {
      if (helperId && runtime) await stopAndRemove(runtime.client, helperId).catch(() => undefined);
      if (stageDir) await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
    }
  } catch (error) {
    if (archivePath) await rm(archivePath, { force: true }).catch(() => undefined);
    if (uploadedObject) {
      await deleteObject(uploadedObject.config, uploadedObject.key).catch((cleanupError: unknown) =>
        logger.warn(
          {
            backupId,
            err: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
          },
          "could not remove an uncommitted remote application backup",
        ),
      );
    }
    const message = error instanceof Error ? error.message : "The backup failed.";
    await updateApplicationBackup(db, backupId, {
      status: "failed",
      finishedAt: new Date(),
      error: message,
    });
    await notifyApplicationBackupFailure(backupId, message);
    throw error;
  }
}

/** Reads the archive from local storage or from the bucket it was uploaded to. */
async function readStoredArchive(
  storagePath: string,
  destination: ApplicationBackupJobRow["destination"],
  organizationId: string,
): Promise<Buffer> {
  if (destination === "local") return decryptBackup(await readFile(storagePath));
  const config = await resolveS3Config(getDb(), organizationId);
  if (!config) {
    throw new Error(
      "This backup lives in a bucket, and this host has no bucket credentials to read it back.",
    );
  }
  const key = storagePath.startsWith(`s3://${config.bucket}/`)
    ? storagePath.slice(`s3://${config.bucket}/`.length)
    : storagePath.replace(/^s3:\/\/[^/]+\//, "");
  return decryptBackup(await getObject(config, key));
}

/**
 * Replaces the application's data folders with one verified backup. The
 * application's containers are stopped during the swap and started again
 * afterwards; a deployment in flight refuses the operation.
 */
export async function runApplicationRestore(backupId: string): Promise<void> {
  const db = getDb();
  const backup = await selectApplicationBackupJob(db, backupId);
  if (!backup) return;

  if (backup.status !== "succeeded" || !backup.storagePath || !backup.folders?.length) {
    await updateApplicationBackup(db, backupId, {
      restoreState: "failed",
      restoreNote: "Only a finished backup with a stored archive can be restored.",
      restoredAt: new Date(),
    });
    return;
  }

  const captured = backup.folders.map((folder) => folder.path);
  if (!foldersMatch(captured, backup.dataPaths)) {
    await updateApplicationBackup(db, backupId, {
      restoreState: "failed",
      restoreNote:
        "The application's data folders changed since this backup; a restore is refused.",
      restoredAt: new Date(),
    });
    return;
  }
  if (await applicationHasActiveDeployment(db, backup.applicationId)) {
    await updateApplicationBackup(db, backupId, {
      restoreState: "failed",
      restoreNote: "A deployment is in progress; restore after it finishes.",
      restoredAt: new Date(),
    });
    return;
  }

  await updateApplicationBackup(db, backupId, {
    restoreState: "running",
    restoreNote: "Restoring…",
  });

  let runtime: RuntimeConnection | null = null;
  let helperId: string | null = null;
  let stageDir: string | null = null;
  const stopped: string[] = [];

  try {
    runtime = await connectServerById(backup.serverId);
    await ensureHelperImage(runtime);

    const archive = await readStoredArchive(
      backup.storagePath,
      backup.destination,
      backup.organizationId,
    );
    const plan: FolderPlan[] = backup.folders.map((folder) => ({
      path: folder.path,
      volume: folder.volume,
    }));

    const containers = await listApplicationContainers(runtime.client, backup.applicationId);
    for (const container of containers) {
      if (container.state !== "running") continue;
      await runtime.client
        .getContainer(container.id)
        .stop({ t: 10 })
        .catch(() => undefined);
      stopped.push(container.id);
    }

    stageDir = await stageFiles({ ...SCRIPTS, "archive.tar": archive });
    helperId = await startHelper(runtime, {
      name: "restore",
      backupId,
      volumes: plan.map((folder) => ({ source: folder.volume, target: folder.path })),
    });
    await uploadStaged(runtime, helperId, stageDir, [...Object.keys(SCRIPTS), "archive.tar"]);

    const wiped = await execCapture(runtime.client, helperId, ["sh", "/tmp/wipe.sh", ...captured]);
    if (wiped.code !== 0) {
      throw new Error(`Clearing the data folders failed: ${wiped.output.toString().slice(-300)}`);
    }

    const restored = await execCapture(runtime.client, helperId, [
      "tar",
      "-xf",
      "/tmp/archive.tar",
      "-C",
      "/",
    ]);
    if (restored.code !== 0) {
      throw new Error(`Extracting the archive failed: ${restored.output.toString().slice(-300)}`);
    }

    const digests = await containerManifests(runtime, helperId, plan);
    const mismatch = folderMismatch(backup.folders, digests);
    if (mismatch) throw new Error(`Restore verification failed: ${mismatch}.`);

    await updateApplicationBackup(db, backupId, {
      restoreState: "succeeded",
      restoredAt: new Date(),
      restoreNote: describeApplicationBackup(backup.folders),
    });
  } catch (error) {
    await updateApplicationBackup(db, backupId, {
      restoreState: "failed",
      restoredAt: new Date(),
      restoreNote: error instanceof Error ? error.message : "The restore failed.",
    });
    throw error;
  } finally {
    if (helperId && runtime) await stopAndRemove(runtime.client, helperId).catch(() => undefined);
    if (stageDir) await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
    if (runtime) {
      for (const id of stopped) {
        await runtime.client
          .getContainer(id)
          .start()
          .catch((error: unknown) =>
            logger.warn(
              { containerId: id, err: error instanceof Error ? error.message : String(error) },
              "could not start the container back after a data restore",
            ),
          );
      }
    }
  }
}

/**
 * Checks a finished backup by restoring its stored archive into throwaway
 * volumes and comparing every folder. It does not stop the application or touch
 * its volumes; the result is recorded on the backup row for the next run.
 */
export type BackupDrillTarget = { id: string | null; name: string };

/**
 * Restores a finished backup somewhere and compares every folder. Without a
 * target it uses the server the application is on; with one, it proves the
 * archive restores on a different host. The target is recorded on the row.
 */
export async function runApplicationBackupDrill(
  backupId: string,
  target?: BackupDrillTarget | null,
): Promise<void> {
  const db = getDb();
  const backup = await selectApplicationBackupJob(db, backupId);
  if (!backup) return;
  const targetServer: BackupDrillTarget = target ?? {
    id: backup.serverId,
    name: backup.serverName ?? "this host",
  };

  const fail = async (note: string): Promise<never> => {
    await updateApplicationBackup(db, backupId, {
      drillState: "failed",
      drilledAt: new Date(),
      drillNote: note,
    });
    throw new Error(note);
  };

  if (backup.status !== "succeeded" || !backup.storagePath || !backup.folders?.length) {
    await fail("Only a finished backup with a stored archive can be drilled.");
    return;
  }
  const folders = backup.folders;
  if (!folders) {
    await fail("Only a finished backup with a stored archive can be drilled.");
    return;
  }
  if (
    !foldersMatch(
      folders.map((folder) => folder.path),
      backup.dataPaths,
    )
  ) {
    await fail("The application's data folders changed since this backup; refusing the drill.");
    return;
  }

  await updateApplicationBackup(db, backupId, {
    drillState: "running",
    drilledAt: new Date(),
    drillNote: "Running…",
    drillServerId: targetServer.id ?? "host",
  });

  const volumes = drillVolumes(backupId, folders);
  const network = `enerthya-drill-${backupId.slice(0, 8)}`;
  const drillDatabases: { id: string; volume: string }[] = [];
  let runtime: RuntimeConnection | null = null;
  try {
    runtime = await connectServerById(targetServer.id);
    await ensureHelperImage(runtime);
    const archive = await readStoredArchive(
      backup.storagePath,
      backup.destination,
      backup.organizationId,
    );
    for (const volume of volumes) {
      await ensureVolume(runtime.client, volume.source, {
        "enerthya.verification": backupId,
      });
    }
    await restoreIntoVolumes(runtime, backupId, archive, folders, volumes);

    const description = describeApplicationBackup(folders);
    const canRecreate = canRecreateContainers(backup);
    let drillNote: string;

    if (!canRecreate) {
      drillNote = `${description} on ${targetServer.name} (containers not recreated: ${whyNotRecreated(backup)})`;
    } else {
      let databaseNote = "";
      try {
        const outcome = await drillEnvironmentDatabases({
          runtime,
          organizationId: backup.organizationId,
          environmentId: backup.environmentId,
          network,
          runId: backupId,
        });
        if ("skipped" in outcome) {
          databaseNote = `; databases not restored: ${outcome.skipped}`;
        } else {
          drillDatabases.push(...outcome.containers);
          databaseNote = `; ${outcome.summary}`;
        }
      } catch (error) {
        throw error;
      }

      try {
        const appSummary = await recreateContainers(runtime, db, backup, volumes, network);
        drillNote = `${description} on ${targetServer.name} (${appSummary}${databaseNote})`;
      } catch (error) {
        if (!(error instanceof ExternalDependencyError)) throw error;
        // The archive is fine; the application needs something the backup never
        // took. That is "not started", not "the backup is bad".
        drillNote = `${description} on ${targetServer.name} (containers not started: needs an external dependency — ${error.reason}${databaseNote})`;
      }
    }
    await updateApplicationBackup(db, backupId, {
      drillState: "succeeded",
      drilledAt: new Date(),
      drillNote,
      drillServerId: targetServer.id ?? "host",
    });
    logger.info(
      { backupId, target: targetServer.name, drillNote },
      "application backup drill verified",
    );
    await notifyApplicationBackupDrillRecovery(backupId);
  } catch (error) {
    const note = error instanceof Error ? error.message : "The drill failed.";
    await updateApplicationBackup(db, backupId, {
      drillState: "failed",
      drilledAt: new Date(),
      drillNote: note,
      drillServerId: targetServer.id ?? "host",
    });
    logger.error(
      { backupId, target: targetServer.name, error: note },
      "application backup drill failed",
    );
    await notifyApplicationBackupDrillFailure(backupId, note);
    throw error;
  } finally {
    if (runtime) {
      for (const container of drillDatabases) {
        await stopAndRemove(runtime.client, container.id).catch(() => undefined);
        await removeVolume(runtime.client, container.volume).catch(() => undefined);
      }
      for (const volume of volumes) {
        await removeVolume(runtime.client, volume.source).catch(() => undefined);
      }
      await removeNetwork(runtime.client, network).catch(() => undefined);
    }
  }
}

/**
 * Restores the oldest backup that has only ever been drilled on its own server
 * onto a different host, when the application has one. This is the check that
 * catches an archive that only restores where it was taken: the panel can be
 * rebuilt from a copy that no other machine could read.
 */
export async function runCrossHostApplicationBackupDrill(now = new Date()): Promise<void> {
  const db = getDb();
  const candidate = await selectCrossHostDrillCandidate(db, now);
  if (!candidate) return;

  const servers = await selectApplicationServers(db, candidate.applicationId);
  const other =
    servers.find((server) => server !== null && server.id !== candidate.serverId) ?? null;
  if (!other && !candidate.serverId) return; // the only host is the one the app runs on

  const target = other ?? { id: null, name: "this host" };
  if (!(await claimApplicationBackupDrill(db, candidate.id))) return;

  try {
    await runApplicationBackupDrill(candidate.id, target);
  } catch {
    // The row already says why; the tick moves on to the next backup.
    logger.warn({ backupId: candidate.id, target: target.name }, "cross-host drill failed");
  }
}

const DRILL_TICK_MS = 10 * 60_000;

/** Tries one cross-host drill every ten minutes. */
export function startApplicationBackupDrills(): void {
  const run = () =>
    void runCrossHostApplicationBackupDrill().catch((error: unknown) =>
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        "could not run a cross-host drill",
      ),
    );
  run();
  const timer = setInterval(run, DRILL_TICK_MS);
  timer.unref();
}

/** Removes every stored archive of an application, before its row is deleted. */
export async function deleteApplicationBackupFiles(
  db: Database,
  applicationId: string,
  organizationId: string,
): Promise<void> {
  const s3 = await resolveS3Config(db, organizationId);
  for (const backup of await selectApplicationBackupFiles(db, applicationId)) {
    if (backup.storagePath?.startsWith("s3://")) {
      if (!s3) continue;
      const prefix = `s3://${s3.bucket}/`;
      if (!backup.storagePath.startsWith(prefix)) continue;
      await deleteObject(s3, backup.storagePath.slice(prefix.length));
    } else if (backup.storagePath) {
      if (!backup.storagePath.startsWith(`${BACKUP_DIR}/`)) continue;
      await rm(backup.storagePath, { force: true }).catch(() => undefined);
    }
  }
}
