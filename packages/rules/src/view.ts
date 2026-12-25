import type { GameEvent, GameView, Player, PlayerId, PlayerView, PrivatePlayer, PublicPlayer, ScreenView, State } from "./types.ts";

export function viewFor(state: State, viewer: "screen"): ScreenView;
export function viewFor(state: State, viewer: PlayerId): PlayerView;
export function viewFor(state: State, viewer: "screen" | PlayerId): GameView;
export function viewFor(state: State, viewer: "screen" | PlayerId): GameView {
  const shared = {
    config: { ...state.config },
    round: state.round,
    phase: state.phase.at === "over" ? { at: "over" as const, winners: [...state.phase.winners] } : { at: state.phase.at },
    players: state.players.map((player) => publicPlayer(state, player)),
  };
  if (viewer === "screen") return { ...shared, viewer };
  const player = state.players[viewer];
  if (!player) throw new RangeError(`Unknown player ${viewer}`);
  return { ...shared, viewer, me: privatePlayer(player) };
}

export const filterEvents = (events: GameEvent[], viewer: "screen" | PlayerId): GameEvent[] =>
  events.filter((event) => event.type !== "secretBonus" || event.player === viewer);

function publicPlayer(state: State, player: Player): PublicPlayer {
  const { id, name, score, ready, secretBonus } = player;
  return {
    id, name, score, ready,
    ...(state.phase.at === "over" && { secretBonus }),
  };
}

function privatePlayer(player: Player): PrivatePlayer {
  const { id, name, score, secretBonus, choice, ready } = player;
  return {
    id, name, score, secretBonus, ready,
    ...(choice !== undefined && { choice }),
  };
}
