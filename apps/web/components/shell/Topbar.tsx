import GlassSurface from "@/components/GlassSurface";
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
    <header className="topbar sticky top-0 z-40">
      <GlassSurface
        width="100%"
        height="4rem"
        borderRadius={0}
        backgroundOpacity={0.55}
        blur={14}
        saturation={1.2}
        refraction={false}
        className="w-full [&>div:last-child]:p-0"
      >
        <div className="flex w-full items-center justify-between gap-4 px-[var(--gutter)]">
          <span className="topbar__org">{organization}</span>
          <div className="topbar__tools">
            <PaletteTrigger />
            <ThemeToggle />
            <UserMenu name={user.name} email={user.email} />
          </div>
        </div>
      </GlassSurface>
    </header>
  );
}
