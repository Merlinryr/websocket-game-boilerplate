import { formatList, type GameEvent, type Lang, type Messages, type PublicPlayer } from "@game/protocol";
import { playerColor } from "@game/ui";
import { badge } from "../atoms/badge.ts";
import { el } from "../atoms/el.ts";

const nameOf = (players: Pick<PublicPlayer, "name">[], id: number) => players[id]?.name ?? `#${id + 1}`;

function renderEvent(t: Messages, lang: Lang, event: GameEvent, players: Pick<PublicPlayer, "name">[], pending: number[]): Node | undefined {
  switch (event.type) {
    case "round": return el("h2", {}, t.common.round(event.round));
    case "reveal":
      return el("div", { class: "beat-reveal" }, [
        el("h2", {}, t.phone.roll.revealTitle(event.round)),
        el("ul", { class: "reveal-list" }, event.entries.map((entry) => {
          const waiting = pending.includes(entry.player);
          return el("li", { class: "reveal-row", style: `--team:${playerColor(entry.player)}` }, [
            el("span", { class: "swatch" }),
            el("strong", {}, nameOf(players, entry.player)),
            badge(t.choices[entry.choice].label),
            entry.clashed && badge(t.screen.clashBadge, "warn"),
            el("span", { class: "muted" }, waiting ? `${entry.base} + ${t.screen.waitingRoll}` : `${entry.base} + d6 ${entry.die} = ${entry.total}`),
          ]);
        })),
      ]);
    case "scored":
      return el("h2", {}, t.screen.events.scored(formatList(event.winners.map((id) => nameOf(players, id)), lang)));
    case "over":
      return el("h2", {}, t.screen.events.over(formatList(event.winners.map((id) => nameOf(players, id)), lang)));
    case "secretBonus": return undefined;
  }
}

export function beatBanner() {
  const node = el("div", { class: "beat panel", role: "status", "data-testid": "beat" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    delete node.dataset.beatKind;
    node.replaceChildren();
  };
  return {
    node,
    clear,
    /** `lifeMs === undefined` holds the banner until replaced or cleared. */
    showEvents(t: Messages, lang: Lang, events: GameEvent[], players: Pick<PublicPlayer, "name">[], pending: number[], lifeMs: number | undefined) {
      clear();
      if ((lifeMs !== undefined && lifeMs <= 0) || !events.length) return false;
      const content = events.map((event) => renderEvent(t, lang, event, players, pending)).filter((item): item is Node => Boolean(item));
      if (!content.length) return false;
      node.dataset.beatKind = events[0]!.type;
      node.replaceChildren(...content);
      if (lifeMs !== undefined) timer = setTimeout(clear, lifeMs);
      return true;
    },
  };
}
