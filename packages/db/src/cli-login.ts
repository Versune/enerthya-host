import { and, eq, gt, lte } from "drizzle-orm";
import type { Database } from "./client";
import { cliLoginCodes } from "./schema";

export type CliLoginCodeInput = {
  id: string;
  codeHash: string;
  userId: string;
  organizationId: string;
  canDeploy: boolean;
  days: number;
  expiresAt: Date;
};

export type ConsumedCliLoginCode = {
  userId: string;
  organizationId: string;
  canDeploy: boolean;
  days: number;
};

export async function createCliLoginCode(db: Database, values: CliLoginCodeInput): Promise<void> {
  // Expired codes are dead weight; clearing them here keeps the table small.
  await db.delete(cliLoginCodes).where(lte(cliLoginCodes.expiresAt, new Date()));
  await db.insert(cliLoginCodes).values(values);
}

/** Deletes the code as it reads it, so a replay finds nothing. */
export async function consumeCliLoginCode(
  db: Database,
  codeHash: string,
  now = new Date(),
): Promise<ConsumedCliLoginCode | null> {
  const [row] = await db
    .delete(cliLoginCodes)
    .where(and(eq(cliLoginCodes.codeHash, codeHash), gt(cliLoginCodes.expiresAt, now)))
    .returning({
      userId: cliLoginCodes.userId,
      organizationId: cliLoginCodes.organizationId,
      canDeploy: cliLoginCodes.canDeploy,
      days: cliLoginCodes.days,
    });
  return row ?? null;
}
