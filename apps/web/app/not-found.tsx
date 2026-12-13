import type { Metadata } from "next";
import { ErrorFrame } from "@/components/errors/ErrorFrame";
import { NotFoundMessage } from "@/components/errors/NotFoundMessage";

export const metadata: Metadata = {
  title: "Not found — Enerthya Host",
};

/** Any address the panel does not have. */
export default function NotFound() {
  return (
    <ErrorFrame>
      <NotFoundMessage
        title="There is no page here."
        detail="The address does not match anything in this panel. Check it for a typo, or start again from the overview."
      />
    </ErrorFrame>
  );
}
