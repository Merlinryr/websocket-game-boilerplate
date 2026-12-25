import type { State } from "./types.ts";

export type Rng = () => number;

/** Integer in `1..sides`. Advances `state.rng` (Mulberry32) unless a fixed draw is queued. */
export function draw(state: State, sides: number): number {
  const fixed = state.fixed.shift();
  if (fixed !== undefined) {
    if (!Number.isInteger(fixed) || fixed < 1 || fixed > sides) {
      throw new RangeError(`Fixed draw ${fixed} is not from 1 to ${sides}`);
    }
    return fixed;
  }
  state.rng = (state.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(state.rng ^ (state.rng >>> 15), 1 | state.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return 1 + Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * sides);
}

export function createRng(seed: number): Rng {
  const source = { rng: seed, fixed: [] as number[] } as State;
  return () => (draw(source, 2 ** 32) - 1) / 2 ** 32;
}
