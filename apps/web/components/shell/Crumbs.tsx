"use client";

import { usePathname } from "next/navigation";
import { sectionFor } from "@/components/shell/nav";

export function Crumbs({ organization }: { organization: string }) {
  const pathname = usePathname();
  const section = sectionFor(pathname);

  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <span className="crumbs__org">{organization}</span>
      <span className="crumbs__sep" aria-hidden="true">
        /
      </span>
      <span className="crumbs__here">{section}</span>
    </nav>
  );
}
