import {
  CLI_LOGIN_KEY_NAME,
  isLoopbackCallbackUrl,
  isValidCliLoginState,
} from "@enerthya/core/cli-login";
import { roleAtLeast } from "@enerthya/core/roles";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthScreen } from "@/components/AuthScreen";
import { CliLoginForm } from "@/components/CliLoginForm";
import { getAuth } from "@/lib/auth";
import { currentOrganization } from "@/lib/current-org";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Authorize the CLI — Enerthya Host",
};

export default async function CliLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callback?: string | string[]; state?: string | string[] }>;
}) {
  const params = await searchParams;
  const callback = typeof params.callback === "string" ? params.callback : "";
  const state = typeof params.state === "string" ? params.state : "";

  if (!isLoopbackCallbackUrl(callback) || !isValidCliLoginState(state)) {
    return (
      <AuthScreen
        title="This CLI login link is not valid."
        lede="The callback or state this link carried is missing or malformed. Run enerthya-host login <url> again and open the link it prints."
        ledgerTitle="What a CLI login asks for"
        ledgerFoot="No code was created"
        facts={[
          {
            term: "Loopback only",
            detail:
              "The panel sends the one-time code only to 127.0.0.1 on the machine running the CLI, never to another host.",
          },
          {
            term: "Short-lived",
            detail:
              "An approved login code is redeemable once, for five minutes, and exchanges for an expiring access key.",
          },
          {
            term: "Your approval",
            detail:
              "An owner or admin in the panel decides whether the CLI can read only or also deploy and roll back.",
          },
        ]}
      >
        <p className="status" role="alert">
          <strong>Nothing was authorized.</strong>
          No login code was created and no access key was issued.
        </p>
      </AuthScreen>
    );
  }

  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) {
    const next = `/cli-login?callback=${encodeURIComponent(callback)}&state=${encodeURIComponent(state)}`;
    redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  }

  const context = await currentOrganization();
  if (!context) {
    return (
      <AuthScreen
        title="No organization is available."
        lede="This account is not a member of any organization on this install, so it cannot authorize a CLI."
        ledgerTitle="Why this door is shut"
        ledgerFoot="No membership"
        facts={[
          {
            term: "Organizations",
            detail:
              "Servers, projects and members belong to an organization. Ask an owner to add you before authorizing the CLI.",
          },
          {
            term: "Role required",
            detail: "Only an owner or admin of the organization can approve a CLI login.",
          },
        ]}
      >
        <p className="status" role="alert">
          <strong>Nothing was authorized.</strong>
          No login code was created and no access key was issued.
        </p>
      </AuthScreen>
    );
  }

  if (!roleAtLeast(context.role, "admin")) {
    return (
      <AuthScreen
        title="Your role cannot authorize the CLI."
        lede="Only an owner or admin of this organization can approve a CLI login."
        ledgerTitle="Why this door is shut"
        ledgerFoot="Role required"
        facts={[
          {
            term: "Owner and admin",
            detail: "Approving a CLI login creates an access key for the organization.",
          },
          {
            term: "Members",
            detail:
              "Members read through the panel. Ask an owner or admin to authorize the CLI for your machine.",
          },
        ]}
      >
        <p className="status" role="alert">
          <strong>Nothing was authorized.</strong>
          No login code was created and no access key was issued.
        </p>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Authorize the CLI."
      lede={`Approve this machine to connect to ${context.organization.name}. The panel creates an access key named ${CLI_LOGIN_KEY_NAME} scoped to this organization and hands it to the CLI running on this machine.`}
      ledgerTitle="What approval does"
      ledgerFoot="One-time code · five minutes"
      facts={[
        {
          term: "Named key",
          detail: `The key is stored as "${CLI_LOGIN_KEY_NAME}" so it can be found and removed from Access keys later.`,
        },
        {
          term: "Read only by default",
          detail:
            "Unless you tick the box, the CLI can read applications, deployments, domains and backups, and cannot change anything.",
        },
        {
          term: "No key in the browser",
          detail:
            "The browser receives a one-time code. The access key itself is returned only to the CLI on this machine.",
        },
      ]}
    >
      <CliLoginForm callback={callback} state={state} />
    </AuthScreen>
  );
}
