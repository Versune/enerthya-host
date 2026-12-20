import type { Metadata } from "next";
import { AuthScreen } from "@/components/AuthScreen";
import { ResetPasswordForm } from "@/components/ResetPasswordForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Choose a new password — Enerthya Host",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  return (
    <AuthScreen
      title="Choose a new password."
      lede="The link in the email can be used once. Opening this page does not spend it."
      ledgerTitle="What this page does"
      ledgerFoot="The token is spent by the request, not by loading this page"
      facts={[
        {
          term: "At least 12 characters",
          detail: "The same minimum the rest of the panel uses.",
        },
        {
          term: "One use",
          detail: "The link stops working once the password is updated.",
        },
        {
          term: "Other sessions",
          detail: "Signing in here ends the install's other sessions.",
        },
      ]}
    >
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <p className="status" role="alert">
          <strong>This link is incomplete.</strong> Request a new one from the sign-in page.
        </p>
      )}
    </AuthScreen>
  );
}
