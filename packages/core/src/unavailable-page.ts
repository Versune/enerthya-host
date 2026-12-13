import { dotMatrix } from "./dot-matrix";

/** The errors a reverse proxy gives when the application behind it does not answer. */
export const UNAVAILABLE_STATUSES = [502, 503, 504] as const;

const TEXT = {
  en: {
    title: "This site is not answering",
    body: "The application behind it did not respond. It may be starting or being updated.",
    hint: "This page tries again by itself.",
  },
  pt: {
    title: "Este site não está respondendo",
    body: "A aplicação por trás dele não respondeu. Ela pode estar iniciando ou sendo atualizada.",
    hint: "Esta página tenta de novo sozinha.",
  },
};

export type PageLanguage = keyof typeof TEXT;

/**
 * What a visitor sees while an application is down. It is read by people who
 * never heard of this panel, so it names neither the panel nor the cause, and it
 * loads nothing: the proxy sends it whole.
 */
export function unavailablePage(status: number, language: PageLanguage): string {
  const { title, body, hint } = TEXT[language];
  const display = dotMatrix(String(status));
  return `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<meta http-equiv="refresh" content="15">
<title>${title}</title>
<style>
:root { --canvas: #f4f5fa; --ink: #16171f; --soft: #6b6f7f; --off: #dfe2ed }
@media (prefers-color-scheme: dark) { :root { --canvas: #0e0f15; --ink: #eef0f7; --soft: #a3a8ba; --off: #262a36 } }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--canvas); color: var(--ink); font: 400 1.0625rem/1.6 system-ui, "Helvetica Neue", Arial, sans-serif }
main { box-sizing: border-box; width: 100%; max-width: 36rem; padding: 2rem 1.5rem }
svg { display: block; width: min(100%, 19rem); margin-bottom: 2.25rem; fill: none; stroke-width: .74; stroke-linecap: round }
h1 { margin: 0 0 .75rem; font-size: clamp(1.5rem, 1.2rem + 1.5vw, 2rem); line-height: 1.15; letter-spacing: -.025em }
p { margin: 0; color: var(--soft) }
p + p { margin-top: .5rem }
</style>
<main>
<svg viewBox="-.5 -.5 ${display.width} ${display.height}" role="img" aria-label="${status}"><path stroke="var(--off)" d="${display.unlit}"/><path stroke="var(--ink)" d="${display.lit}"/></svg>
<h1>${title}</h1>
<p>${body}</p>
<p>${hint}</p>
</main>
</html>`;
}
