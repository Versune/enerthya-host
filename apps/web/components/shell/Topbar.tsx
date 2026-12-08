import { PaletteTrigger } from "@/components/shell/PaletteTrigger";
import { UserMenu } from "@/components/shell/UserMenu";
import { ThemeToggle } from "@/components/ThemeToggle";

export function Topbar({
  organization,
  user,
}: {
  organization: string;
  user: { name: string; email: string };
}) {
  return (
    <header className="topbar sticky top-0 z-40 border-b border-[var(--ink)] bg-[var(--paper)] supports-[backdrop-filter]:bg-[color-mix(in_srgb,var(--paper)_76%,transparent)] backdrop-blur-xl backdrop-saturate-150">
      <span className="topbar__org">{organization}</span>
      <div className="topbar__tools">
        <PaletteTrigger />
        <ThemeToggle />
        <UserMenu name={user.name} email={user.email} />
      </div>
    </header>
  );
}
