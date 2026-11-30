import { Brand } from "@/components/Brand";

export type Fact = { term: string; detail: string };

const STEPS = ["clone", "build", "health check", "swap"];
const NODE_X = [48, 200, 352, 504];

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
    <div className="auth-blueprint">
      <header className="auth-top">
        <Brand />
        <span className="auth-top__meta">Self-hosted panel</span>
      </header>

      <main className="auth-split" id="main">
        <section className="auth-canvas">
          <span className="auth-kicker">Panel access</span>
          <h1 className="auth-headline">{title}</h1>
          <p className="auth-intro">{lede}</p>

          <figure className="auth-drawing">
            <svg viewBox="0 0 640 128" fill="none" aria-hidden="true">
              <path d="M60 44H572" stroke="currentColor" strokeOpacity="0.5" />
              {NODE_X.map((x, index) => (
                <g key={STEPS[index]}>
                  <rect x={x} y={32} width="24" height="24" stroke="currentColor" />
                  <text
                    x={x + 12}
                    y={76}
                    fill="currentColor"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                    textAnchor="middle"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </text>
                  <text
                    x={x + 12}
                    y={94}
                    fill="currentColor"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                    textAnchor="middle"
                    opacity="0.75"
                  >
                    {STEPS[index]}
                  </text>
                </g>
              ))}
              <path d="M60 112H572" stroke="currentColor" strokeOpacity="0.7" />
              <path d="M60 106v12M572 106v12" stroke="currentColor" strokeOpacity="0.7" />
              <text
                x="316"
                y="124"
                fill="currentColor"
                fontFamily="var(--font-mono)"
                fontSize="9"
                textAnchor="middle"
                opacity="0.75"
              >
                four steps, one host
              </text>
            </svg>
            <figcaption>Deploy pipeline</figcaption>
          </figure>

          <dl className="auth-register" aria-labelledby="board-title">
            <span className="auth-register__title" id="board-title">
              {ledgerTitle}
            </span>
            {facts.map((fact) => (
              <div key={fact.term}>
                <dt>{fact.term}</dt>
                <dd>{fact.detail}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="auth-sheet">
          <div className="auth-sheet__head">
            <span>Local account</span>
            <span aria-hidden="true">01</span>
          </div>
          {children}
          <p className="auth-sheet__foot">{ledgerFoot}</p>
        </section>
      </main>

      <footer className="auth-bottom">
        <span>Enerthya Host · Apache-2.0</span>
        <span>No telemetry</span>
        <span>No third-party requests</span>
      </footer>
    </div>
  );
}
