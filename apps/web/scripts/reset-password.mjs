#!/usr/bin/env node
/**
 * Resets one local account's password.
 *
 * Local installs have no mail server, so "forgot password" has nowhere to send
 * a link: the only honest reset is the operator writing a new hash straight
 * into this install's Postgres. That is what this does, using better-auth's own
 * hash function so `/sign-in` accepts it.
 *
 *   node scripts/reset-password.mjs someone@example.com
 *   node scripts/reset-password.mjs someone@example.com --dry-run
 *
 * The password is read from a hidden prompt: it is never printed, logged or
 * passed as an argument.
 */
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { hashPassword } from "better-auth/crypto";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const email = args.find((arg) => !arg.startsWith("--")) ?? "";

if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("Usage: node scripts/reset-password.mjs <email> [--dry-run]");
  process.exit(1);
}

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: process.stdin.isTTY === true,
});
// Never echo what is typed.
rl._writeToOutput = () => {};

// Buffer lines instead of using rl.question twice: when stdin is piped, both
// lines can arrive in the same tick and the second question would never see
// its answer.
const buffered = [];
const waiting = [];
rl.on("line", (line) => {
  const waiter = waiting.shift();
  if (waiter) waiter(line);
  else buffered.push(line);
});
const nextLine = () => {
  const ready = buffered.shift();
  if (ready !== undefined) return Promise.resolve(ready);
  return new Promise((resolve) => waiting.push(resolve));
};

process.stdout.write(`New password for ${email}: `);
const password = await nextLine();
process.stdout.write("\nRepeat it: ");
const confirm = await nextLine();
process.stdout.write("\n");
rl.close();

if (password.length < 8) {
  console.error("Use at least 8 characters.");
  process.exit(1);
}
if (password !== confirm) {
  console.error("The two entries do not match.");
  process.exit(1);
}

const hash = await hashPassword(password);

if (dryRun) {
  console.log(`dry run: generated a ${hash.length}-character hash; nothing written.`);
  process.exit(0);
}

const quotedEmail = email.replace(/'/g, "''");
const sql = [
  "update account",
  `set password = '${hash.replace(/'/g, "''")}', updated_at = now()`,
  "where provider_id = 'credential'",
  `and user_id = (select id from "user" where email = '${quotedEmail}')`,
].join(" ");

const container = process.env.ENERTHYA_DB_CONTAINER ?? "enerthya-postgres-1";
const dbUser = process.env.ENERTHYA_DB_USER ?? "enerthya";
const dbName = process.env.ENERTHYA_DB_NAME ?? "enerthya";
// The panel listens on 8420 under Docker Compose; override when it is bound elsewhere.
const panelUrl = process.env.ENERTHYA_URL ?? "http://127.0.0.1:8420";

const output = execFileSync(
  "docker",
  ["exec", container, "psql", "-U", dbUser, "-d", dbName, "-tAc", sql],
  { encoding: "utf8" },
);

if (output.trim().startsWith("UPDATE 1")) {
  console.log(`Password updated for ${email}. Sign in at ${panelUrl}/sign-in`);
} else {
  console.error(`No credential account for ${email}; nothing changed.`);
  process.exit(1);
}
