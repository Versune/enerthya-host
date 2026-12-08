"use client";

import { ReactLenis } from "lenis/react";
import type { ReactNode } from "react";
import { useMotionAllowed } from "@/lib/use-motion-allowed";

/**
 * Smooth scrolling is a pointer enhancement. Touch and reduced-motion users
 * keep the browser's native scroll, and Lenis never starts its frame loop for
 * them. Anchors offset by the sticky topbar height so a section title is never
 * hidden under it.
 */
export function SmoothScroll({ children }: { children: ReactNode }) {
  const allowed = useMotionAllowed();

  if (!allowed) return <>{children}</>;

  return (
    <ReactLenis root options={{ lerp: 0.1, anchors: { offset: -80 } }}>
      {children}
    </ReactLenis>
  );
}
