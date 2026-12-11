import { Reveal } from "@/components/motion/Reveal";

export function PageHeader({
  label,
  title,
  icon,
  children,
}: {
  label: string;
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Reveal>
      <header className="page__head">
        <div className="page__title-row">
          <span className="page__label">{label}</span>
          <h1 className="page__title">
            {icon ? <span className="page__icon">{icon}</span> : null}
            {title}
          </h1>
        </div>
        <p className="page__lede">{children}</p>
      </header>
    </Reveal>
  );
}
