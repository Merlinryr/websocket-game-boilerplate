import type { Phase } from "@game/protocol";
import { playerColor } from "@game/ui";
import type { Context } from "../../context.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

export function gameOverView({ t, view, send }: Context, phase: Extract<Phase, { at: "over" }>): HTMLElement {
  const won = phase.winners.includes(view.me.id);
  const ranked = [...view.players].sort((a, b) => (b.score + (b.secretBonus ?? 0)) - (a.score + (a.secretBonus ?? 0)));
  return el("section", { class: "view-shell", "data-testid": "over-view" },
    el("h1", {}, won ? t.phone.over.youWon : t.phone.over.gameOver),
    el("ul", { class: "list" }, ...ranked.map((player) => {
      const bonus = player.secretBonus ?? 0;
      return el("li", { class: player.id === view.me.id ? "list-row me" : "list-row", style: `--team:${playerColor(player.id)}` },
        el("span", { class: "swatch" }),
        el("span", { class: "grow" }, player.name),
        el("span", { class: "hint" }, `${player.score} + ${bonus}`),
        el("strong", {}, String(player.score + bonus)),
      );
    })),
    el("div", { class: "row" },
      button({ testid: "restart-game", variant: "primary", onclick: () => send({ type: "restart" }) }, t.phone.over.playAgain),
      button({ testid: "return-lobby", onclick: () => send({ type: "restart", toLobby: true }) }, t.phone.over.returnLobby),
    ),
  );
}
