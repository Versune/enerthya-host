import { createHash } from "node:crypto";
import { execCapture, type RuntimeConnection, stopAndRemove } from "@enerthya/core/runtime";
import tar from "tar-fs";

const READY_TIMEOUT_MS = 90_000;

export type RedisDigest = { keys: number; digest: string };

export function redisEnv(password: string): string[] {
  return [`REDISCLI_AUTH=${password}`];
}

export async function waitForRedis(
  runtime: RuntimeConnection,
  containerId: string,
  password: string,
): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const result = await execCapture(runtime.client, containerId, ["redis-cli", "ping"], {
      env: redisEnv(password),
    }).catch(() => ({ code: 1, output: Buffer.alloc(0) }));
    if (result.code === 0 && result.output.toString().includes("PONG")) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("Redis did not accept connections within 90s.");
}

/**
 * A deterministic digest of every key and its serialized value. SCAN walks the
 * keyspace; DUMP values are hashed with Redis' own SHA1; the sorted lines are
 * hashed once more in the worker so a restore comparison does not depend on the
 * order keys were visited. The first line is `count|` so the JSON is never
 * ambiguous for an empty database.
 */
const DIGEST_LUA = `local cursor='0'
local keys={}
repeat
  local r=redis.call('SCAN',cursor,'COUNT',1000)
  cursor=r[1]
  for _,k in ipairs(r[2]) do keys[#keys+1]=k end
until cursor=='0'
table.sort(keys)
local parts={}
for _,k in ipairs(keys) do
  local t=redis.call('TYPE',k).ok
  local d=redis.call('DUMP',k)
  parts[#parts+1]=k..':'..t..':'..(d and redis.sha1hex(d) or '')
end
return tostring(#keys)..'|'..table.concat(parts,'\\n')`;

export async function redisKeyDigest(
  runtime: RuntimeConnection,
  containerId: string,
  password: string,
): Promise<RedisDigest> {
  const result = await execCapture(
    runtime.client,
    containerId,
    ["redis-cli", "--raw", "EVAL", DIGEST_LUA, "0"],
    { env: redisEnv(password) },
  );
  if (result.code !== 0) {
    throw new Error(`Reading Redis keys failed: ${result.output.toString().slice(-300)}`);
  }
  const raw = result.output.toString();
  const text = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
  const separator = text.indexOf("|");
  const keys = Number(separator > 0 ? text.slice(0, separator) : Number.NaN);
  if (!Number.isInteger(keys) || keys < 0) {
    throw new Error(`Redis returned an unexpected digest: ${text.slice(0, 120)}`);
  }
  const body = text.slice(separator + 1);
  return { keys, digest: createHash("sha256").update(body).digest("hex") };
}

const RDB_SCRIPT =
  'rm -f "$ENERTHYA_RDB_FILE"; redis-cli --rdb "$ENERTHYA_RDB_FILE" >/dev/null 2>/tmp/redis-rdb.err; code=$?; if [ "$code" -ne 0 ]; then cat /tmp/redis-rdb.err; exit "$code"; fi; cat "$ENERTHYA_RDB_FILE"';

/** Asks Redis for an RDB snapshot and returns its bytes. */
export async function redisGenerateRdb(
  runtime: RuntimeConnection,
  containerId: string,
  password: string,
  backupId: string,
): Promise<Buffer> {
  const rdbPath = `/tmp/enerthya-${backupId.slice(0, 8)}.rdb`;
  const result = await execCapture(runtime.client, containerId, ["sh", "-c", RDB_SCRIPT], {
    env: [...redisEnv(password), `ENERTHYA_RDB_FILE=${rdbPath}`],
    maxBytes: 512 * 1024 * 1024,
  });
  if (result.code !== 0 || !result.output.subarray(0, 5).equals(Buffer.from("REDIS"))) {
    throw new Error(`Redis did not write a valid RDB: ${result.output.toString().slice(-300)}`);
  }
  return result.output;
}

/**
 * Boots a throwaway Redis with the uploaded RDB and waits until it answers.
 * The caller keeps the container id to read the digest or to drop it later.
 */
export async function redisStartThrowaway(
  runtime: RuntimeConnection,
  input: {
    containerName: string;
    image: string;
    labelKey: string;
    labelValue: string;
    directory: string;
    fileName: string;
    password: string;
  },
): Promise<string> {
  const { client } = runtime;
  const container = await client.createContainer({
    name: input.containerName,
    Image: input.image,
    Entrypoint: ["sleep", "600"],
    Labels: { "enerthya.managed": "true", [input.labelKey]: input.labelValue },
    HostConfig: {
      AutoRemove: false,
      Memory: 512 * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      PidsLimit: 256,
      LogConfig: { Type: "json-file", Config: { "max-size": "1m", "max-file": "1" } },
    },
  });
  try {
    await container.start();
    const archive = tar.pack(input.directory, { entries: [input.fileName] });
    await container.putArchive(archive, { path: "/tmp" });
    const copy = await execCapture(client, container.id, [
      "sh",
      "-c",
      'cp "$1" /data/dump.rdb',
      "sh",
      `/tmp/${input.fileName}`,
    ]);
    if (copy.code !== 0) {
      throw new Error(`Copying the RDB failed: ${copy.output.toString().slice(-300)}`);
    }
    const started = await execCapture(client, container.id, [
      "sh",
      "-c",
      'redis-server --daemonize yes --requirepass "$1" --dir /data --dbfilename dump.rdb --appendonly no',
      "sh",
      input.password,
    ]);
    if (started.code !== 0) {
      throw new Error(`Starting Redis on the RDB failed: ${started.output.toString().slice(-300)}`);
    }
    await waitForRedis(runtime, container.id, input.password);
    return container.id;
  } catch (error) {
    await stopAndRemove(client, container.id).catch(() => undefined);
    throw error;
  }
}
