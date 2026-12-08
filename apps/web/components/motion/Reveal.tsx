"use client";

import type { ReactNode } from "react";
import { InView } from "@/components/motion-primitives/in-view";
import { useMotionAllowed } from "@/lib/use-motion-allowed";

/**
 * Reveals a section once when it enters the viewport. Reduced motion and touch
 * render the content immediately, so nothing is ever hidden behind an effect
 * that will not run.
 */
export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const allowed = useMotionAllowed();

  if (!allowed) return <div className={className}>{children}</div>;

  return (
    <InView
      className={className}
      once
      variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}
      transition={{ duration: 0.24, ease: "easeOut" }}
    >
      {children}
    </InView>
  );
}
