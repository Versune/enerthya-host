"use client";

import { useEffect, useState } from "react";

/**
 * Motion effects are an enhancement. A coarse pointer (touch) or a reduced
 * motion preference gets the plain element, with no listener and no transform.
 */
export function useMotionAllowed(): boolean {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    setAllowed(
      window.matchMedia("(pointer: fine)").matches &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  }, []);

  return allowed;
}
