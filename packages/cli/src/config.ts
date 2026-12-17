import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { CliError } from "./errors";

export type Connection = { url: string; key: string };

const connectHint = "Run: enerthya-host connect <url> <key>";
const invalidAddressHint = "Example: enerthya-host connect http://127.0.0.1:8420 <key>";

export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new CliError("That is not a valid panel address.", invalidAddressHint);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new CliError(
      "The panel address must start with http:// or https://.",
      invalidAddressHint,
    );
  }
  if (url.search || url.hash) {
    throw new CliError(
      "The panel address cannot have a query string or a hash.",
      invalidAddressHint,
    );
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${pathname}`;
}

export function configFile(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(env.HOME ?? homedir(), ".config");
  return join(base, "enerthya-host", "config.json");
}

function normalizeKey(raw: string): string {
  const key = raw.trim();
  if (!key) throw new CliError("The access key is empty.");
  return key;
}

export async function writeConnection(
  connection: Connection,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const url = normalizeUrl(connection.url);
  const key = normalizeKey(connection.key);
  const path = configFile(env);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify({ url, key }, null, 2), { mode: 0o600 });
  // writeFile only applies the mode when it creates the file.
  await chmod(path, 0o600);
  return path;
}

const savedSchema = z.object({ url: z.string(), key: z.string() });

export async function readConnection(env: NodeJS.ProcessEnv = process.env): Promise<Connection> {
  const envUrl = env.ENERTHYA_URL;
  const envKey = env.ENERTHYA_KEY;
  if (envUrl || envKey) {
    if (!envUrl || !envKey) {
      throw new CliError("Set both ENERTHYA_URL and ENERTHYA_KEY, or run enerthya-host connect.");
    }
    return { url: normalizeUrl(envUrl), key: normalizeKey(envKey) };
  }
  let raw: string;
  try {
    raw = await readFile(configFile(env), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new CliError("Not connected to a panel.", connectHint);
    }
    throw error;
  }
  let parsed: z.infer<typeof savedSchema>;
  try {
    parsed = savedSchema.parse(JSON.parse(raw));
  } catch {
    throw new CliError("The saved connection is unreadable.", connectHint);
  }
  return { url: normalizeUrl(parsed.url), key: normalizeKey(parsed.key) };
}
