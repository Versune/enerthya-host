import type { Metadata } from "next";
import { AuthScreen } from "@/components/AuthScreen";
import { ForgotPasswordForm } from "@/components/ForgotPasswordForm";

export const metadata: Metadata = {
  title: "Reset password — Enerthya Host",
};

export default function ForgotPasswordPage() {
  return (
    <AuthScreen
      title="Reset your password."
      lede="If this install sends mail, a link goes to the address of the account you name."
      ledgerTitle="What this page does"
      ledgerFoot="No address is revealed, whether or not it has an account"
      facts={[
        {
          term: "One request",
          detail: "The panel answers the same way whether or not the address exists.",
        },
        {
          term: "Single use",
          detail: "The link works once and expires. Request a new one if it does not.",
        },
        {
          term: "No relay",
          detail:
            "Without SMTP configured there is nothing to send to; the install docs cover resetting the password from the host.",
        },
      ]}
    >
      <ForgotPasswordForm />
    </AuthScreen>
  );
}
