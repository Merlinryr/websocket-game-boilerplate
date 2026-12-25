export const TIMERS = {
  discuss: 0,
  choose: 0,
} as const;
export type TimerKey = keyof typeof TIMERS;

export const BEATS = {
  round: 2400,
  reveal: 4200,
  scored: 3200,
  over: 0,
} as const;
export type BeatKey = keyof typeof BEATS;

export type TimerMode = "normal" | "fast" | "frozen";

const MIN_MS = 10;

export const scaleMs = (ms: number, factor: number): number =>
  ms * factor > 0 ? Math.max(MIN_MS, Math.round(ms * factor)) : 0;

/** Zero stays zero; positive durations stay at least MIN_MS. */
const scale = <Key extends string>(table: Record<Key, number>, factor: number) =>
  Object.fromEntries(
    Object.entries<number>(table).map(([key, ms]) => [key, scaleMs(ms, factor)]),
  ) as Record<Key, number>;

export const scaleTimers = (factor: number): Record<TimerKey, number> => scale(TIMERS, factor);
export const scaleBeats = (factor: number): Record<BeatKey, number> => scale(BEATS, factor);
