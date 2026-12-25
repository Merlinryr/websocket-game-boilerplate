import { formatList, type GameEvent, type Lang, type Messages, type PlayerId, type PlayerView } from "@game/protocol";

export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function phaseLabel(t: Messages, view: PlayerView): string {
  if (view.phase.at === "over") return t.phases.over;
  return `${t.common.roundOf(view.round, view.config.rounds)} · ${t.phases[view.phase.at]}`;
}

export const playerName = (view: PlayerView, id: PlayerId): string =>
  view.players[id]?.name ?? `#${id + 1}`;

export function beatLines(t: Messages, lang: Lang, event: GameEvent, view: PlayerView): string[] {
  switch (event.type) {
    case "round": return [t.phone.roll.roundTitle(event.round)];
    case "reveal": return [t.phone.roll.revealTitle(event.round)];
    case "scored": return [t.phone.roll.scoredTitle(formatList(event.winners.map((id) => playerName(view, id)), lang))];
    case "secretBonus": return event.player === view.me.id ? [t.phone.roll.bonusTitle(event.bonus)] : [];
    case "over": return [t.phone.roll.overTitle(formatList(event.winners.map((id) => playerName(view, id)), lang))];
  }
}
