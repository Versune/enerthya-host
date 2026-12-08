"use client";

import { useEffect, useRef } from "react";

const MAX_OFFSET = 5;

/**
 * Pulls a control a few pixels toward a fine pointer. It is an enhancement
 * only: touch, keyboard and reduced-motion users get the unmodified control,
 * and the click target never moves more than {@link MAX_OFFSET} pixels.
 */
export function useMagnetic<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;

    const move = (event: PointerEvent) => {
      const rect = node.getBoundingClientRect();
      const x = event.clientX - (rect.left + rect.width / 2);
      const y = event.clientY - (rect.top + rect.height / 2);
      const reach = Math.max(rect.width, rect.height) * 0.75;
      const distance = Math.hypot(x, y);
      if (distance > reach) return;

      const pull = 1 - distance / reach;
      const offsetX = (x / (rect.width / 2)) * MAX_OFFSET * pull;
      const offsetY = (y / (rect.height / 2)) * MAX_OFFSET * pull;

      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        node.style.transform = `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0)`;
      });
    };

    const reset = () => {
      cancelAnimationFrame(frame);
      node.style.transform = "";
    };

    node.addEventListener("pointermove", move);
    node.addEventListener("pointerleave", reset);
    return () => {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", reset);
      cancelAnimationFrame(frame);
      node.style.transform = "";
    };
  }, []);

  return ref;
}
