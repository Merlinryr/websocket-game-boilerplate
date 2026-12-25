import type { GameView, PlayerId } from "@game/protocol";

export type BoardDelta = {
  phaseChanged: boolean;
  newlyReady: Set<PlayerId>;
  newlyUnready: Set<PlayerId>;
  scoreDelta: Map<PlayerId, number>;
};

export function diffViews(prev: GameView | undefined, next: GameView): BoardDelta {
  const delta: BoardDelta = {
    phaseChanged: !prev || prev.round !== next.round || prev.phase.at !== next.phase.at,
    newlyReady: new Set(),
    newlyUnready: new Set(),
    scoreDelta: new Map(),
  };
  if (!prev || prev.round > next.round) return delta;
  const oldById = new Map(prev.players.map((p) => [p.id, p]));
  for (const player of next.players) {
    const old = oldById.get(player.id);
    if (!old) continue;
    const gain = player.score - old.score;
    if (gain > 0) delta.scoreDelta.set(player.id, gain);
    if (player.ready && !old.ready) delta.newlyReady.add(player.id);
    if (!delta.phaseChanged && !player.ready && old.ready) delta.newlyUnready.add(player.id);
  }
  return delta;
}
