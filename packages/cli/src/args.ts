import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { MAX_OUTPUT_LINES } from "@enerthya/core/output-request";
import { z } from "zod";
import { CliError } from "./errors";

export type Parsed =
  | { name: "help" }
  | { name: "connect"; url: string; key: string }
  | { name: "login"; url: string }
  | { name: "apps"; json: boolean }
  | { name: "app"; target: string; json: boolean }
  | { name: "deployments"; app?: string; status?: string; limit?: number; json: boolean }
  | { name: "deployment"; id: string; lines?: number; json: boolean }
  | { name: "logs"; target: string; lines?: number; json: boolean }
  | { name: "domains"; json: boolean }
  | { name: "databases"; json: boolean }
  | { name: "backups"; target: string; limit?: number; json: boolean }
  | { name: "restore-backup"; backup: string; json: boolean; confirm: boolean }
  | { name: "drill-backup"; backup: string; json: boolean }
  | { name: "app-backups"; target: string; limit?: number; json: boolean }
  | { name: "deploy"; target: string; json: boolean }
  | { name: "rollback"; target: string; json: boolean };

const HELP_HINT = "Run: enerthya-host help";
const MAX_LIMIT = 50;

const jsonOption = { type: "boolean" } as const;
const confirmOption = { type: "boolean" } as const;
const linesOption = { type: "string" } as const;
const limitOption = { type: "string" } as const;
const appOption = { type: "string" } as const;
const statusOption = { type: "string" } as const;

type Spec = {
  options: ParseArgsOptionsConfig;
  positionals: number;
  missing?: string;
  extra?: string;
};

const specs: Record<string, Spec> = {
  connect: {
    options: {},
    positionals: 2,
    missing: "connect needs two arguments: <url> <key>.",
    extra: "connect needs two arguments: <url> <key>.",
  },
  login: {
    options: {},
    positionals: 1,
    missing: "login needs the panel address: <url>.",
    extra: "login takes one panel address: <url>.",
  },
  apps: { options: { json: jsonOption }, positionals: 0, extra: "apps takes no arguments." },
  app: {
    options: { json: jsonOption },
    positionals: 1,
    missing: "app needs a target: an application name or id.",
    extra: "app takes one target: an application name or id.",
  },
  deployments: {
    options: {
      json: jsonOption,
      app: appOption,
      status: statusOption,
      limit: limitOption,
    },
    positionals: 0,
    extra: "deployments takes no arguments.",
  },
  deployment: {
    options: { json: jsonOption, lines: linesOption },
    positionals: 1,
    missing: "deployment needs a deployment id.",
    extra: "deployment takes one deployment id.",
  },
  logs: {
    options: { json: jsonOption, lines: linesOption },
    positionals: 1,
    missing: "logs needs a target: an application name or id.",
    extra: "logs takes one target: an application name or id.",
  },
  domains: { options: { json: jsonOption }, positionals: 0, extra: "domains takes no arguments." },
  databases: {
    options: { json: jsonOption },
    positionals: 0,
    extra: "databases takes no arguments.",
  },
  backups: {
    options: { json: jsonOption, limit: limitOption },
    positionals: 1,
    missing: "backups needs a target: a database name or id.",
    extra: "backups takes one target: a database name or id.",
  },
  "restore-backup": {
    options: { json: jsonOption, confirm: confirmOption },
    positionals: 1,
    missing: "restore-backup needs a backup id.",
    extra: "restore-backup takes one backup id.",
  },
  "drill-backup": {
    options: { json: jsonOption },
    positionals: 1,
    missing: "drill-backup needs a backup id.",
    extra: "drill-backup takes one backup id.",
  },
  "app-backups": {
    options: { json: jsonOption, limit: limitOption },
    positionals: 1,
    missing: "app-backups needs a target: an application name or id.",
    extra: "app-backups takes one target: an application name or id.",
  },
  deploy: {
    options: { json: jsonOption },
    positionals: 1,
    missing: "deploy needs a target: an application name or id.",
    extra: "deploy takes one target: an application name or id.",
  },
  rollback: {
    options: { json: jsonOption },
    positionals: 1,
    missing: "rollback needs a target: an application name or id.",
    extra: "rollback takes one target: an application name or id.",
  },
};

function wholeNumber(raw: string, flag: "--lines" | "--limit", max: number): number {
  const parsed = z.coerce.number().int().min(1).max(max).safeParse(raw);
  if (!parsed.success) {
    throw new CliError(`${flag} must be a whole number from 1 to ${max}.`);
  }
  return parsed.data;
}

/**
 * parseArgs treats a value starting with a dash as another option when it follows a string
 * option, so `--lines -1` would be "ambiguous" instead of reaching the range check. Attach it
 * to its option as `--lines=-1`.
 */
function joinNumericOptionValues(args: string[]): string[] {
  const joined: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    const next = args[index + 1];
    if (
      (arg === "--lines" || arg === "--limit") &&
      next !== undefined &&
      /^-(?:\d|\.)/.test(next)
    ) {
      joined.push(`${arg}=${next}`);
      index++;
    } else {
      joined.push(arg);
    }
  }
  return joined;
}

export function parseCommand(argv: string[]): Parsed {
  const command = argv[0];
  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    return { name: "help" };
  }

  const spec = specs[command];
  if (!spec) {
    throw new CliError(`Unknown command "${command}".`, HELP_HINT);
  }

  let positionals: string[];
  let values: Record<string, string | boolean | (string | boolean)[] | undefined>;
  try {
    const result = parseArgs({
      args: joinNumericOptionValues(argv.slice(1)),
      options: spec.options,
      allowPositionals: true,
      strict: true,
    });
    positionals = result.positionals;
    values = result.values;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(message, HELP_HINT);
  }

  if (positionals.length < spec.positionals) {
    throw new CliError(spec.missing ?? `${command} is missing an argument.`, HELP_HINT);
  }
  if (positionals.length > spec.positionals) {
    throw new CliError(spec.extra ?? `${command} takes no extra arguments.`, HELP_HINT);
  }

  const json = values.json === true;
  const confirm = values.confirm === true;
  const lines =
    typeof values.lines === "string"
      ? wholeNumber(values.lines, "--lines", MAX_OUTPUT_LINES)
      : undefined;
  const limit =
    typeof values.limit === "string" ? wholeNumber(values.limit, "--limit", MAX_LIMIT) : undefined;

  switch (command) {
    case "connect":
      return { name: "connect", url: positionals[0].trim(), key: positionals[1].trim() };
    case "login":
      return { name: "login", url: positionals[0].trim() };
    case "apps":
      return { name: "apps", json };
    case "app":
      return { name: "app", target: positionals[0], json };
    case "deployments":
      return {
        name: "deployments",
        ...(typeof values.app === "string" ? { app: values.app } : {}),
        ...(typeof values.status === "string" ? { status: values.status } : {}),
        ...(limit !== undefined ? { limit } : {}),
        json,
      };
    case "deployment":
      return {
        name: "deployment",
        id: positionals[0],
        ...(lines !== undefined ? { lines } : {}),
        json,
      };
    case "logs":
      return {
        name: "logs",
        target: positionals[0],
        ...(lines !== undefined ? { lines } : {}),
        json,
      };
    case "domains":
      return { name: "domains", json };
    case "databases":
      return { name: "databases", json };
    case "backups":
      return {
        name: "backups",
        target: positionals[0],
        ...(limit !== undefined ? { limit } : {}),
        json,
      };
    case "restore-backup":
      return {
        name: "restore-backup",
        backup: positionals[0],
        json,
        confirm,
      };
    case "drill-backup":
      return { name: "drill-backup", backup: positionals[0], json };
    case "app-backups":
      return {
        name: "app-backups",
        target: positionals[0],
        ...(limit !== undefined ? { limit } : {}),
        json,
      };
    case "deploy":
      return { name: "deploy", target: positionals[0], json };
    case "rollback":
      return { name: "rollback", target: positionals[0], json };
    default:
      throw new CliError(`Unknown command "${command}".`, HELP_HINT);
  }
}
