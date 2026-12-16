import { useEffect, useState } from "react";

/** How long things animate out (ms). Matches the durations in main-window.css. */
export const LEAVE_MS = 200;

/** True when the user asked the OS for less motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Keeps something rendered for `ms` after `open` turns false, so it can play a
 * closing animation. `leaving` is true during that time. Unmounts at once when
 * the user prefers reduced motion.
 */
export function usePresence(open: boolean, ms = LEAVE_MS): { mounted: boolean; leaving: boolean } {
  const [mounted, setMounted] = useState(open);
  // Opening shows at once: adjust state while rendering rather than in an effect.
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setMounted(false), prefersReducedMotion() ? 0 : ms);
    return () => clearTimeout(timer);
  }, [open, ms]);

  return { mounted: open || mounted, leaving: !open && mounted };
}
