import { Fragment } from "react";
import { Brand } from "@/components/Brand";
import { ThemeToggle } from "@/components/ThemeToggle";

export type Fact = { term: string; detail: string };

/** The real steps every deployment walks; labels only, no invented figures. */
const PIPELINE = ["clone", "build", "health check", "swap"];

export function AuthScreen({
  title,
  lede,
  ledgerTitle,
  facts,
  ledgerFoot,
  children,
}: {
  title: string;
  lede: string;
  ledgerTitle: string;
  facts: Fact[];
  ledgerFoot: string;
  children: React.ReactNode;
}) {
  return (
    <div className="frame">
      <header className="frame__bar">
        <Brand />
        <div className="frame__tools">
          <span className="frame__env">Self-hosted panel</span>
          <ThemeToggle />
        </div>
      </header>

      <main className="auth" id="main">
        <section className="auth__form">
          <h1 className="title">{title}</h1>
          <p className="lede">{lede}</p>
          {children}
        </section>

        {/* biome-ignore lint/performance/noImgElement: one small file, already the size it is shown at */}
        <img
          className="auth__mark"
          src="/images/symbol-color.webp"
          alt=""
          width={800}
          height={610}
        />

        <aside className="auth__facts-box" aria-labelledby="facts-title">
          <h2 className="auth__facts-title" id="facts-title">
            {ledgerTitle}
          </h2>
          <dl className="auth__facts">
            {facts.map((fact) => (
              <Fragment key={fact.term}>
                <dt>{fact.term}</dt>
                <dd>{fact.detail}</dd>
              </Fragment>
            ))}
            <dt>Every deploy walks</dt>
            <dd>
              <ol className="auth__pipeline">
                {PIPELINE.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </dd>
          </dl>
          <p className="auth__foot">{ledgerFoot}</p>
        </aside>
      </main>

      <footer className="frame__foot">
        <span>Enerthya Host · Apache-2.0</span>
        <span>No telemetry</span>
        <span>No third-party requests</span>
      </footer>
    </div>
  );
}
