import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import "./panel.css";

export const metadata: Metadata = {
  title: {
    default: "Sign in — Enerthya Host",
    template: "%s",
  },
  description:
    "The Enerthya Host panel runs on this machine. Local accounts, local Postgres, no telemetry.",
  applicationName: "Enerthya Host panel",
  // Static files in public/ rather than the app/ metadata convention: they are
  // assets, not routes, and the standalone bundle copies public/ verbatim.
  icons: {
    icon: "/icon.png",
    apple: "/apple-icon.png",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  colorScheme: "dark light",
  themeColor: "#0a0a0a",
};

/**
 * Applies a stored theme before first paint. Dark is the panel's working
 * scene; a stored light choice still wins before the first paint.
 */
const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t}}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        {/* Before the styles ask for it, so the first text is already in it. */}
        <link
          rel="preload"
          href="/fonts/host-grotesk-latin-var.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/* beforeInteractive runs the theme before paint and keeps React from
            warning about a raw script tag inside a component tree. */}
        <Script id="theme" strategy="beforeInteractive">
          {THEME_SCRIPT}
        </Script>
      </head>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {children}
        <div id="live" className="sr-only" role="status" aria-live="polite" />
      </body>
    </html>
  );
}
