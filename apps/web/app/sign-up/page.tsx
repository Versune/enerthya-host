import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthScreen } from "@/components/AuthScreen";
import { SignUpForm } from "@/components/SignUpForm";
import { getAuth } from "@/lib/auth";
import { safeNextPath } from "@/lib/next-path";
import { signUpOpenFor } from "@/lib/registration";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create an account — Enerthya Host",
};

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (session) redirect(next);

  if (!(await signUpOpenFor())) {
    return (
      <AuthScreen
        title="Registration is closed."
        lede="This install already has its account. Anyone else joins through an invitation link."
        ledgerTitle="Why this door is shut"
        ledgerFoot="Registration closed"
        facts={[
          {
            term: "The first account",
            detail:
              "Creating the first account claims the machine. After that, anyone who could sign up would create an organization on this hardware.",
          },
          {
            term: "Invitations",
            detail:
              "An owner or admin sends them from the Members screen. Open the link you were sent: it creates your account and adds it to the organization.",
          },
        ]}
      >
        <p className="status">
          <strong>Already have an account?</strong>
          <Link href={next !== "/" ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in"}>
            Sign in
          </Link>
        </p>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Create the first account."
      lede="The account and its organization are written to this install's database. Nothing leaves the machine to create them."
      ledgerTitle="What setup will not ask for"
      ledgerFoot="First run only"
      facts={[
        {
          term: "No email step",
          detail:
            "No verification message and no reset link until mail is configured; the password is the way in.",
        },
        {
          term: "Organization",
          detail:
            "Servers, projects and members belong to a team. The first account owns the one created here.",
        },
        {
          term: "Roles",
          detail:
            "owner, admin and member. Invite people and change their roles from the Members screen.",
        },
      ]}
    >
      <SignUpForm next={next} />
    </AuthScreen>
  );
}
