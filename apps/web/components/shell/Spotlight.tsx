"use client";

import { useEffect } from "react";

/**
 * A colourless light that follows a fine pointer across the dashboard. It is
 * presentational only: the overlay never receives events, and touch or
 * reduced-motion users never get the listener at all. The coordinates live in
 * CSS variables so the gradient stays in the stylesheet.
 */
export function Spotlight() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const root = document.documentElement;
    let frame = 0;

    const show = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        root.style.setProperty("--spotlight-x", `${event.clientX}px`);
        root.style.setProperty("--spotlight-y", `${event.clientY}px`);
        root.style.setProperty("--spotlight-opacity", "1");
      });
    };

    const hide = () => {
      cancelAnimationFrame(frame);
      root.style.setProperty("--spotlight-opacity", "0");
    };

    window.addEventListener("pointermove", show);
    document.documentElement.addEventListener("pointerleave", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("pointermove", show);
      document.documentElement.removeEventListener("pointerleave", hide);
      window.removeEventListener("blur", hide);
      cancelAnimationFrame(frame);
      root.style.removeProperty("--spotlight-x");
      root.style.removeProperty("--spotlight-y");
      root.style.removeProperty("--spotlight-opacity");
    };
  }, []);

  return <div className="spotlight" aria-hidden />;
}
