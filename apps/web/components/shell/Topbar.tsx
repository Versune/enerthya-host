import { Crumbs } from "@/components/shell/Crumbs";

export function Topbar({ organization }: { organization: string }) {
  return (
    <header className="topbar">
      <Crumbs organization={organization} />
    </header>
  );
}
