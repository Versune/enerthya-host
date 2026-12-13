import { countUsers, getDb, selectInvitation } from "@enerthya/db";
import { z } from "zod";

/**
 * Who may create an account on this install: the first account, which claims
 * the machine, and after that only someone holding an invitation link.
 *
 * Knowing an invited address is not proof of holding the link, so the request
 * has to carry the invitation's id. Only owners and admins can read those ids.
 */
export function registrationAllowed(userCount: number): boolean {
  return userCount === 0;
}

/**
 * An invitation can be accepted while it is pending and inside its window.
 * Kept pure so the rule is testable without a session or a database.
 */
export function invitationAcceptable(
  invitation: { status: string; expiresAt: Date },
  now: Date = new Date(),
): boolean {
  return invitation.status === "pending" && invitation.expiresAt.getTime() > now.getTime();
}

const invitationIdSchema = z.string().min(1).max(128);

export type SignUpGate = {
  /** Whether the account may be created. */
  allowed: boolean;
  /** Whether this account is the one claiming the install. */
  claim: boolean;
};

/** `invitationId` comes straight from the request body, so it is untrusted. */
export async function signUpGate(
  request: { email?: string; invitationId?: unknown } = {},
): Promise<SignUpGate> {
  const userCount = await countUsers(getDb());
  if (registrationAllowed(userCount)) return { allowed: true, claim: true };
  return { allowed: await holdsInvitation(request), claim: false };
}

async function holdsInvitation(request: {
  email?: string;
  invitationId?: unknown;
}): Promise<boolean> {
  const id = invitationIdSchema.safeParse(request.invitationId);
  const email = request.email?.trim().toLowerCase();
  if (!id.success || !email) return false;
  const invitation = await selectInvitation(getDb(), id.data);
  return (
    invitation !== null &&
    invitationAcceptable(invitation) &&
    invitation.email.trim().toLowerCase() === email
  );
}

export async function signUpOpenFor(): Promise<boolean> {
  return (await signUpGate()).allowed;
}
