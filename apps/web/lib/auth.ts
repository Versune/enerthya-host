import { enqueueOrganizationTeardown } from "@enerthya/core/queue";
import * as schema from "@enerthya/db";
import { getDb, isInstallOwner, notifyChannel, snapshotOrganizationTeardown } from "@enerthya/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { organization, twoFactor } from "better-auth/plugins";
import { signUpGate } from "@/lib/registration";

/**
 * better-auth reads its secret and database lazily so `next build` never needs
 * a live Postgres or an ENCRYPTION_KEY. The first request that touches auth
 * pays for the pool, and a missing variable fails loudly there instead of
 * shipping a session signed with an empty key.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function createAuth() {
  const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  // Verification is only enforceable when the install can actually send mail.
  // Without SMTP the invitation link stays the sole channel, so requiring a
  // verified address would lock every invitee out.
  const smtpConfigured = Boolean(process.env.ENERTHYA_SMTP_HOST);

  return betterAuth({
    appName: "Enerthya Host",
    baseURL,
    secret: required("BETTER_AUTH_SECRET"),
    trustedOrigins: [
      baseURL,
      ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean) ?? []),
    ],
    // Secure only when the browser is actually on TLS. The default install is
    // loopback HTTP, and WebKit refuses to send a Secure cookie over http; the
    // operator serving through a TLS proxy sets BETTER_AUTH_URL to the https URL,
    // or forces it with BETTER_AUTH_SECURE_COOKIES=true.
    advanced: {
      useSecureCookies:
        process.env.BETTER_AUTH_SECURE_COOKIES !== undefined
          ? process.env.BETTER_AUTH_SECURE_COOKIES === "true"
          : baseURL.startsWith("https://"),
    },
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
        organization: schema.organizations,
        member: schema.members,
        invitation: schema.invitations,
        twoFactor: schema.twoFactors,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      // The first account claims the install; after that only an invitation
      // link for the address opens the door (enforced in databaseHooks below).
      disableSignUp: false,
      // With a relay the link goes through it like every other message. The
      // URL better-auth builds points at its own callback, so this sends the
      // panel's page, which posts the token to the same endpoint. Without a
      // relay there is nothing to send to; the install docs cover the script.
      sendResetPassword: async ({ user, token, url }) => {
        if (!smtpConfigured) return;
        const link = `${new URL(url).origin}/reset-password?token=${encodeURIComponent(token)}`;
        await notifyChannel(
          getDb(),
          "email_send",
          JSON.stringify({
            to: user.email,
            subject: "Reset your Enerthya Host password",
            text: `Reset your password: ${link}`,
            html: `<p>Reset your password: <a href="${link}">${link}</a></p>`,
          }),
        ).catch(() => undefined);
      },
      // A new password means the old sessions are not the ones anymore.
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: {
      sendOnSignUp: smtpConfigured,
      sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
        await notifyChannel(
          getDb(),
          "email_send",
          JSON.stringify({
            to: user.email,
            subject: "Verify your address on Enerthya Host",
            text: `Confirm your address: ${url}`,
            html: `<p>Confirm your address: <a href="${url}">${url}</a></p>`,
          }),
        ).catch(() => undefined);
      },
    },
    user: {
      additionalFields: {
        installOwner: {
          type: "boolean",
          required: false,
          input: false,
          returned: false,
          defaultValue: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (
            user: { email?: string },
            context: { body?: { invitationId?: unknown } } | null,
          ) => {
            const gate = await signUpGate({
              email: user.email,
              invitationId: context?.body?.invitationId,
            });
            if (!gate.allowed) {
              throw new APIError("FORBIDDEN", {
                message: "Registration is closed on this install. Ask an owner for an invitation.",
              });
            }
            return { data: { ...user, installOwner: gate.claim } };
          },
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 8,
      updateAge: 60 * 60,
    },
    plugins: [
      organization({
        // Only the account that claimed the install may create an
        // organization. Without this, any invited member could create one,
        // become its owner and reach the host deploy surfaces.
        allowUserToCreateOrganization: async (user: { id: string }) =>
          isInstallOwner(getDb(), user.id),
        membershipLimit: 100,
        requireEmailVerificationOnInvitation: smtpConfigured,
        organizationHooks: {
          // The cascade removes every row the worker would use to find the
          // containers, volumes and dumps, so capture them first.
          beforeDeleteOrganization: async ({ organization }) => {
            await snapshotOrganizationTeardown(getDb(), organization.id);
          },
          afterDeleteOrganization: async ({ organization }) => {
            await notifyChannel(getDb(), "proxy_publish", "{}").catch(() => undefined);
            const redisUrl = process.env.REDIS_URL;
            if (!redisUrl) return;
            await enqueueOrganizationTeardown(redisUrl, organization.id).catch(() => undefined);
          },
        },
      }),
      twoFactor(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let cached: Auth | undefined;

export function getAuth(): Auth {
  cached ??= createAuth();
  return cached;
}
