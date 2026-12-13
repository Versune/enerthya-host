import type { Metadata } from "next";
import { NotFoundMessage } from "@/components/errors/NotFoundMessage";

export const metadata: Metadata = {
  title: "Not found — Enerthya Host",
};

/** An application, a deployment or a database that is not there for this organization. */
export default function DashboardNotFound() {
  return (
    <NotFoundMessage
      title="Nothing was found at this address."
      detail="It may have been removed, or it may belong to an organization other than the one you have open."
    />
  );
}
