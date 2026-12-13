import type { ReactNode } from "react";
import { Brand } from "@/components/Brand";

/** A whole page for an error that happened outside the dashboard's own frame. */
export function ErrorFrame({ children }: { children: ReactNode }) {
  return (
    <div className="frame">
      <header className="frame__bar">
        <Brand />
        <span className="frame__env">Self-hosted panel</span>
      </header>
      <main className="error-page" id="main">
        {children}
      </main>
    </div>
  );
}
