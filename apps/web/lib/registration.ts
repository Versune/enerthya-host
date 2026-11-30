import { countUsers, getDb } from "@enerthya/db";

/**
 * Who may create an account on this install.
 *
 * Only the first account: it claims the machine. There is no invitation flow
 * yet, and an address matching a pending invitation is not proof that the
 * person holds the link, so it must not open registration on its own.
 */
export function registrationAllowed(userCount: number): boolean {
  return userCount === 0;
}

export type SignUpGate = {
  /** Whether the account may be created. */
  allowed: boolean;
  /** Whether this account is the one claiming the install. */
  claim: boolean;
};

export async function signUpGate(): Promise<SignUpGate> {
  const userCount = await countUsers(getDb());
  const allowed = registrationAllowed(userCount);
  return { allowed, claim: allowed };
}

export async function signUpOpenFor(): Promise<boolean> {
  return (await signUpGate()).allowed;
}
