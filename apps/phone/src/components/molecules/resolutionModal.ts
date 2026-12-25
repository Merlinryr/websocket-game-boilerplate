import { formatList, type Lang, type Messages, type PlayerView, type ServerMessage } from "@game/protocol";
import { playSound } from "@game/ui";
import { beatLines, playerName } from "../../utils/format.ts";
import { patch } from "../../utils/patch.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

type Beat = Extract<ServerMessage, { type: "beat" }>;

export function resolutionModal(roll: () => void) {
  const live = el("div", { class: "beat-live", "aria-live": "polite" });
  const node = el("div", { class: "beat-modal", role: "dialog", "aria-labelledby": "beat-title", tabindex: "-1", "data-testid": "beat" }, live);
  node.hidden = true;
  let shown: { beat: Beat; t: Messages; lang: Lang; view: PlayerView } | null = null;
  let sent = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let opener: Element | null = null;

  function close() {
    clearTimeout(timer);
    shown = null;
    sent = false;
    if (node.hidden) return;
    const hadFocus = node.contains(document.activeElement);
    node.hidden = true;
    live.replaceChildren();
    if (hadFocus && opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }

  function render(fresh = false) {
    if (!shown) return;
    const { beat: { events, roll: prompt }, t, lang, view } = shown;
    const me = view.me.id;
    const pending = prompt?.pending ?? [];
    const mustThrow = pending.includes(me);
    const lines = events.flatMap((event) => beatLines(t, lang, event, view));
    const myDie = events.flatMap((event) => (event.type === "reveal" ? event.entries.filter((e) => e.player === me && e.die > 0).map((e) => e.die) : []));
    if (!lines.length && !mustThrow && !myDie.length) return close();

    const dieBtn = mustThrow && button({ testid: "roll-die", variant: "primary", disabled: sent, onclick: throwDie, class: "roll-btn" }, t.phone.roll.rollDie);
    const next = el("div", { class: "panel beat-card" },
      el("h2", { id: "beat-title" }, ...lines.map((line) => el("span", { class: "beat-line" }, line))),
      myDie.length > 0 && el("p", { class: "die-result" }, `d6: ${myDie[0]}`),
      dieBtn || el("p", { class: "hint" }, pending.length
        ? t.phone.roll.waitingFor(formatList(pending.map((id) => playerName(view, id)), lang))
        : t.phone.roll.watchScreen),
    );

    if (node.hidden) opener = document.activeElement;
    if (fresh || !live.firstChild) live.replaceChildren(next);
    else patch(live.firstChild, next);
    if (node.hidden || !node.contains(document.activeElement)) {
      node.hidden = false;
      (node.querySelector<HTMLButtonElement>('[data-testid="roll-die"]:enabled') ?? node).focus();
    }
  }

  function throwDie() {
    if (sent) return;
    sent = true;
    navigator.vibrate?.(40);
    playSound("reveal");
    roll();
    render();
    node.focus();
  }

  return {
    node,
    close,
    show(beat: Beat, t: Messages, lang: Lang, view: PlayerView) {
      const again = Boolean(shown?.beat.roll?.pending.length && beat.roll);
      clearTimeout(timer);
      if (!beat.roll?.pending.includes(view.me.id)) sent = false;
      shown = { beat, t, lang, view };
      render(!again);
      if (!beat.roll?.pending.length) timer = setTimeout(close, beat.durationMs);
    },
    relabel(t: Messages, lang: Lang) {
      if (shown) shown = { ...shown, t, lang };
      render();
    },
    retry() {
      sent = false;
      render();
    },
  };
}
