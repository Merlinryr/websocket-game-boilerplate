import type { RollPrompt } from "@game/protocol";
import type { GameEvent, PlayerId } from "@game/rules";

/** Returns the players who own dice in a beat starting with `event`. */
export function diceOf(event: GameEvent): { kind: RollPrompt["kind"]; owners: PlayerId[] } | undefined {
  if (event.type === "reveal" && event.entries.length) {
    return { kind: "reveal", owners: event.entries.map(({ player }) => player) };
  }
  return undefined;
}

/** Masks unthrown dice so clients cannot see results before players tap roll. */
export function maskDice(events: GameEvent[], pending: PlayerId[]): GameEvent[] {
  if (!pending.length) return events;
  return events.map((event) => {
    if (event.type !== "reveal") return event;
    return {
      ...event,
      entries: event.entries.map((entry) =>
        pending.includes(entry.player) ? { ...entry, die: 0, total: entry.base } : entry,
      ),
    };
  });
}
