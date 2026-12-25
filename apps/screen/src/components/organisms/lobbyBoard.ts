import { BOT_KINDS, MAX_PLAYERS, MIN_PLAYERS, withLangParam, type Lang, type Link, type LobbyView, type Messages } from "@game/protocol";
import { playerColor } from "@game/ui";
import { badge } from "../atoms/badge.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { qrBox } from "../molecules/qrBox.ts";

export const lobbyBoard = (t: Messages, lang: Lang, { code, players, localUrl }: LobbyView, send: Link["send"], setup: Node) =>
  el("section", { class: "muster" }, [
    el("div", { class: "panel ledger" }, [
      el("h1", {}, t.phases.lobby),
      el("p", { class: "hint" }, t.screen.scanOrEnter),
      el("p", { class: "room-code", "data-testid": "room-code" }, code),
      el("h2", {}, t.common.playersCount(players.length, MAX_PLAYERS)),
      el("ul", { class: "seats", "data-testid": "seats" }, players.map(({ id, name, bot, connected }) =>
        el("li", { class: "seat-row", style: `--team:${playerColor(id)}` }, [
          el("span", { class: "swatch" }),
          el("span", { class: "seat-name" }, name),
          bot ? badge(t.common.botKind(bot)) : connected ? badge(t.common.connected, "good") : badge(t.common.offline, "bad"),
          bot && button(t.screen.remove, `remove-bot-${id}`, () => send({ type: "removeBot", playerId: id }), { class: "btn-ghost", "aria-label": t.screen.removeAria(name) }),
        ]))),
      el("div", { class: "row" }, BOT_KINDS.map((kind) =>
        button(t.screen.addBot(kind), `add-bot-${kind}`, () => send({ type: "addBot", kind }), { disabled: players.length >= MAX_PLAYERS }))),
      button(t.screen.startGame, "start-btn", () => send({ type: "start" }), { class: "btn-primary", disabled: players.length < MIN_PLAYERS }),
      players.length < MIN_PLAYERS && el("p", { class: "hint" }, t.common.needPlayers(MIN_PLAYERS, MAX_PLAYERS)),
      setup,
    ]),
    qrBox(t, withLangParam(localUrl, lang)),
  ]);
