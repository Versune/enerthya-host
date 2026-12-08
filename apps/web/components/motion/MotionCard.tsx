"use client";

import type { ReactNode } from "react";
import { Spotlight } from "@/components/motion-primitives/spotlight";
import { Tilt } from "@/components/motion-primitives/tilt";
import { useMotionAllowed } from "@/lib/use-motion-allowed";

/**
 * A card with a subtle tilt and a pointer spotlight. Both are enhancements:
 * touch and reduced-motion users get the same card without either effect.
 */
export function MotionCard({ children, className }: { children: ReactNode; className?: string }) {
  const allowed = useMotionAllowed();

  if (!allowed) return <div className={className}>{children}</div>;

  return (
    <Tilt className={className} rotationFactor={4}>
      <Spotlight size={220} />
      {children}
    </Tilt>
  );
}
