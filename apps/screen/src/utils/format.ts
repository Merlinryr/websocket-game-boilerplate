import { formatList, type GameEvent, type GameView, type Lang, type Messages, type PublicPlayer } from "@game/protocol";

export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function phaseLabel(t: Messages, view: GameView): string {
  if (view.phase.at === "over") return t.phases.over;
  return `${t.common.roundOf(view.round, view.config.rounds)} · ${t.phases[view.phase.at]}`;
}

const nameOf = (players: Pick<PublicPlayer, "name">[], id: number) => players[id]?.name ?? `#${id + 1}`;

export function formatEvent(t: Messages, lang: Lang, event: GameEvent, players: Pick<PublicPlayer, "name">[]): string {
  switch (event.type) {
    case "round": return t.screen.events.round(event.round);
    case "reveal":
      return event.entries
        .map((entry) => t.screen.events.revealEntry(
          nameOf(players, entry.player), t.choices[entry.choice].label, entry.base, entry.die, entry.total, entry.clashed,
        ))
        .join(" · ");
    case "scored": return t.screen.events.scored(formatList(event.winners.map((id) => nameOf(players, id)), lang));
    case "over": return t.screen.events.over(formatList(event.winners.map((id) => nameOf(players, id)), lang));
    case "secretBonus": return "";
  }
}
