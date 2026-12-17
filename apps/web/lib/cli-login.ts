import { randomUUID } from "node:crypto";
import { ACCESS_KEY_DAYS } from "@enerthya/core/access-key-days";
import { CLI_LOGIN_CODE_TTL_MS, CLI_LOGIN_KEY_NAME } from "@enerthya/core/cli-login";
import { generateCliLoginCode, hashCliLoginCode } from "@enerthya/core/cli-login-code";
import { roleAtLeast } from "@enerthya/core/roles";
import { consumeCliLoginCode, createCliLoginCode, getDb, getMemberRole } from "@enerthya/db";
import { createAccessKey } from "./access-keys";
import type { AccessKeyInput } from "./validation/access-key";

export class CliLoginError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CliLoginError";
  }
}

export async function authorizeCliLogin(
  owner: { organizationId: string; userId: string },
  input: { callback: string; state: string; canDeploy: boolean; days: number },
): Promise<string> {
  const { code, hash } = generateCliLoginCode();
  await createCliLoginCode(getDb(), {
    id: randomUUID(),
    codeHash: hash,
    userId: owner.userId,
    organizationId: owner.organizationId,
    canDeploy: input.canDeploy,
    days: input.days,
    expiresAt: new Date(Date.now() + CLI_LOGIN_CODE_TTL_MS),
  });

  const callback = new URL(input.callback);
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", input.state);
  return callback.toString();
}

export async function exchangeCliLoginCode(code: string): Promise<string | null> {
  const row = await consumeCliLoginCode(getDb(), hashCliLoginCode(code));
  if (!row) return null;

  const role = await getMemberRole(getDb(), row.organizationId, row.userId);
  if (!role || !roleAtLeast(role, "admin")) {
    throw new CliLoginError("Your role cannot authorize the CLI.", 403);
  }

  const days = ACCESS_KEY_DAYS.find((choice) => choice === row.days);
  if (!days) throw new CliLoginError("This login is invalid.", 400);

  const key = await createAccessKey(
    { organizationId: row.organizationId, userId: row.userId },
    { name: CLI_LOGIN_KEY_NAME, canDeploy: row.canDeploy, days: days as AccessKeyInput["days"] },
  );
  if (!key) throw new CliLoginError("Not a member anymore", 403);
  return key;
}
