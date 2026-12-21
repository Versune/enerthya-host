import { z } from "zod";
import { parseCommand } from "./args";
import { execute, fail } from "./commands";
import { normalizeUrl, readConnection, writeConnection } from "./config";
import { CliError } from "./errors";
import { loginThroughPanel } from "./login";
import { type Fetch, McpClient } from "./mcp";

export const HELP = `enerthya-host — companion CLI for an Enerthya Host panel

Usage:
  enerthya-host connect <url> <key>            Save the panel address and an access key
  enerthya-host login <url>                    Sign in through the panel and save an access key
  enerthya-host apps [--json]                  List applications
  enerthya-host app <name|id> [--json]         One application: settings, domains, variables
  enerthya-host deployments [--app <name|id>] [--status <state>] [--limit N] [--json]
  enerthya-host deployment <id> [--lines N] [--json]  One deployment, its services and log
  enerthya-host logs <name|id> [--lines N] [--json]   Last lines the running container printed
  enerthya-host domains [--json]               Addresses and certificates
  enerthya-host databases [--json]             Managed databases and latest backups
  enerthya-host backups <name|id> [--limit N] [--json]  Backups of one database
  enerthya-host app-backups <name|id> [--limit N] [--json]  Backups of one application
  enerthya-host restore-backup <backup-id> --confirm [--json]   Queue a restore (destructive; requires --confirm)
enerthya-host drill-backup <backup-id> [--json]        Check a finished backup by restoring it into throwaway volumes
  enerthya-host deploy <name|id> [--json]      Start a deployment (needs Can deploy and roll back)
  enerthya-host rollback <name|id> [--json]    Roll back to the previous running version
  enerthya-host help                           This text

Environment: ENERTHYA_URL and ENERTHYA_KEY override the saved connection.`;

export type Io = {
  out(line: string): void;
  err(line: string): void;
  env?: NodeJS.ProcessEnv;
  fetch?: Fetch;
};

const unreadable = "The panel sent an answer this CLI does not understand.";

export async function runCli(argv: string[], io: Io): Promise<number> {
  try {
    const parsed = parseCommand(argv);
    if (parsed.name === "help") {
      io.out(HELP);
      return 0;
    }
    if (parsed.name === "connect") {
      const url = normalizeUrl(parsed.url);
      const key = parsed.key;
      const client = new McpClient({ url, key }, io.fetch);
      const outcome = await client.callTool("list_applications", {});
      if (!outcome.ok) fail(outcome);
      const list = z.array(z.unknown()).safeParse(outcome.data);
      if (!list.success) throw new CliError(unreadable);
      await writeConnection({ url, key }, io.env ?? process.env);
      io.out(`Connected to ${url}. ${list.data.length} applications visible.`);
      return 0;
    }
    if (parsed.name === "login") {
      const result = await loginThroughPanel(parsed.url, io);
      io.out(`Connected to ${result.url}. ${result.count} applications visible.`);
      return 0;
    }
    const connection = await readConnection(io.env ?? process.env);
    const client = new McpClient(connection, io.fetch ?? fetch);
    io.out(await execute(parsed, client));
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      io.err(`error: ${error.message}`);
      if (error.hint) io.err(`hint: ${error.hint}`);
      return 1;
    }
    io.err(`error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
