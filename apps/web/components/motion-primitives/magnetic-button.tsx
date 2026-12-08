"use client";

import type { ReactNode } from "react";
import { useMotionAllowed } from "@/lib/use-motion-allowed";
import { Magnetic } from "./magnetic";

/**
 * The Motion Primitives magnetic wrapper, mounted only where the effect makes
 * sense: a fine pointer and no reduced-motion preference. Everywhere else the
 * child renders untouched, so touch and keyboard users keep the same button.
 */
export function MagneticButton({ children }: { children: ReactNode }) {
  const allowed = useMotionAllowed();

  if (!allowed) return <>{children}</>;

  return (
    <Magnetic intensity={0.4} range={100}>
      {children}
    </Magnetic>
  );
}
