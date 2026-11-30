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
          <h1 className="title auth__title">{title}</h1>
          <p className="lede auth__lede">{lede}</p>
          {children}
        </section>

        <aside className="auth__board" aria-labelledby="board-title">
          <div className="auth__board-head">
            <span className="auth__board-title" id="board-title">
              {ledgerTitle}
            </span>
          </div>

          <div className="auth__masonry">
            {facts.map((fact, index) => (
              <article
                className={`auth__card${index === 1 ? " auth__card--inverse" : ""}`}
                key={fact.term}
              >
                <h2>{fact.term}</h2>
                <p>{fact.detail}</p>
              </article>
            ))}
            <article className="auth__card">
              <h2>Every deploy walks</h2>
              <ol className="auth__pipeline">
                {PIPELINE.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </article>
          </div>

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
