import type { LobbyView, Messages, PlayerId } from "@game/protocol";
import { playerColor } from "@game/ui";
import { badge } from "../atoms/badge.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { status } from "../atoms/status.ts";

export const lobbyView = (t: Messages, { code, players }: LobbyView, you: PlayerId | undefined, leave: () => void) =>
  el("section", { class: "view-shell", "data-testid": "lobby-view" },
    el("h1", {}, t.common.room(code)),
    el("ul", { class: "list" }, ...players.map(({ id, name, bot, connected }) =>
      el("li", { class: id === you ? "list-row me" : "list-row", style: `--team:${playerColor(id)}` },
        el("span", { class: "swatch" }),
        el("span", { class: "grow" }, name, id === you && el("em", {}, t.common.youSuffix)),
        bot ? badge(t.common.bot) : connected ? badge(t.common.connected, "good") : badge(t.common.offline, "warn"),
      ))),
    status(t.phone.lobby.waitStart),
    button({ testid: "leave", variant: "danger", onclick: leave }, t.phone.leave),
  );
