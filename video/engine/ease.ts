// Easing curves. Each maps progress 0..1 to eased progress, with f(0) = 0 and f(1) = 1.

/** Maps linear progress in 0..1 to eased progress. */
export type Ease = (progress: number) => number;

/** Constant speed. */
export const linear: Ease = (p) => p;

/** Fast start, soft landing. The default for things that arrive. */
export const out: Ease = (p) => 1 - (1 - p) ** 3;

/** Slow start, fast finish. For things that leave. */
export const into: Ease = (p) => p ** 3;

/** Soft at both ends. For things that travel from one place to another. */
export const inOut: Ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

/** Overshoots a little and settles. For stamps, ticks and badges. */
export const back: Ease = (p) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;

/** Limits a number to 0..1. */
export const clamp = (value: number): number => Math.min(1, Math.max(0, value));
