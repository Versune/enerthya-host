import Link from "next/link";
import { DotCode } from "./DotCode";

const PLACES = [
  { href: "/applications", label: "Applications" },
  { href: "/deployments", label: "Deployments" },
  { href: "/databases", label: "Databases" },
  { href: "/servers", label: "Servers" },
];

export function NotFoundMessage({ title, detail }: { title: string; detail: string }) {
  return (
    <section className="error-message">
      <DotCode code="404" />
      <h1 className="error-message__title">{title}</h1>
      <p className="error-message__detail">{detail}</p>
      <div className="error-message__actions">
        <Link className="btn" href="/">
          Open the overview
        </Link>
      </div>
      <nav className="error-message__places" aria-label="Other places">
        <span>Or go to</span>
        {PLACES.map((place) => (
          <Link href={place.href} key={place.href}>
            {place.label}
          </Link>
        ))}
      </nav>
    </section>
  );
}
