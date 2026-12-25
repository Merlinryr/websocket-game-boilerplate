import type { GameView, Link, Messages, PlayerId } from "@game/protocol";
import { playerColor } from "@game/ui";
import { phaseLabel } from "../../utils/format.ts";
import { badge } from "../atoms/badge.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

export function commandBar(t: Messages, view: GameView, clock: Node, pauseBtn: Node | false) {
  const readyCount = view.phase.at === "over" ? undefined : `${view.players.filter((p) => p.ready).length}/${view.players.length}`;
  return el("div", { class: "row command-bar" }, [
    el("strong", {}, phaseLabel(t, view)),
    readyCount && badge(`${t.common.ready}: ${readyCount}`),
    clock,
    pauseBtn,
  ]);
}

export function gameBoard(t: Messages, view: GameView, send: Link["send"], header: Node | false, inactive: PlayerId[] = []) {
  const playersGrid = el("div", { class: "players-grid" }, view.players.map((player) => {
    const away = inactive.includes(player.id);
    return el("article", { class: "panel player-card", style: `--team:${playerColor(player.id)}` }, [
      el("div", { class: "row" }, [
        el("span", { class: "swatch" }),
        el("strong", { class: "seat-name" }, player.name),
      ]),
      el("p", { class: "score-value" }, t.common.score(player.score)),
      el("div", { class: "row" }, [
        view.phase.at !== "over" && (player.ready ? badge(t.common.ready, "good") : badge(t.common.waiting)),
        away && badge(t.common.inactive, "warn"),
      ]),
    ]);
  }));

  if (view.phase.at !== "over") {
    return el("section", { class: "board-view" }, [header, playersGrid]);
  }

  const ranked = [...view.players].sort((a, b) => (b.score + (b.secretBonus ?? 0)) - (a.score + (a.secretBonus ?? 0)));
  const winners = new Set(view.phase.winners);
  const table = el("section", { class: "panel scores-panel", "data-testid": "final-scores" }, [
    el("h2", {}, t.screen.finalScores),
    el("table", { class: "scores-table" }, [
      el("thead", {}, [el("tr", {}, [
        el("th", {}, t.screen.colPlayer),
        el("th", {}, t.screen.colScore),
        el("th", {}, t.screen.colBonus),
        el("th", {}, t.screen.colTotal),
      ])]),
      el("tbody", {}, ranked.map((player) => {
        const bonus = player.secretBonus ?? 0;
        const total = player.score + bonus;
        return el("tr", { class: winners.has(player.id) ? "winner-row" : undefined, style: `--team:${playerColor(player.id)}` }, [
          el("td", {}, [el("span", { class: "swatch" }), " ", player.name]),
          el("td", {}, String(player.score)),
          el("td", {}, `+${bonus}`),
          el("td", {}, [el("strong", {}, String(total))]),
        ]);
      })),
    ]),
    el("div", { class: "row" }, [
      button(t.screen.playAgain, "restart-game", () => send({ type: "restart" }), { class: "btn-primary" }),
      button(t.screen.returnLobby, "return-lobby", () => send({ type: "restart", toLobby: true })),
    ]),
  ]);

  return el("section", { class: "board-view" }, [header, table]);
}
