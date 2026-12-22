export const DASHBOARD_BAR_ANIMATION_MS = 160;
/** Teto de publicação da animação da barra de RAM. */
export const DASHBOARD_BAR_MAX_HZ = 120;

interface FrameClock {
  now: () => number;
  request: (callback: (time: number) => void) => number;
  cancel: (id: number) => void;
}

// Short transition of the memory bar, capped at DASHBOARD_BAR_MAX_HZ.
export function animateValue(
  from: number, to: number,
  publish: (value: number) => void, clock: FrameClock,
): () => void {
  const started = clock.now();
  const interval = 1000 / DASHBOARD_BAR_MAX_HZ;
  let lastSlot = 0;
  let frame = 0;
  let stopped = false;
  const tick = (time: number) => {
    if (stopped) return;
    const progress = Math.min(1, Math.max(0, (time - started) / DASHBOARD_BAR_ANIMATION_MS));
    const slot = Math.floor((time - started + 0.01) / interval);
    if (progress === 1 || slot > lastSlot) {
      publish(from + (to - from) * progress);
      // Keep the requested cadence without accumulating rounding drift.
      lastSlot = slot;
    }
    if (progress < 1) frame = clock.request(tick);
  };
  if (from === to) return () => {};
  frame = clock.request(tick);
  return () => { stopped = true; clock.cancel(frame); };
}
