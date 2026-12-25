import { MAX_WHISPER_LEN } from "@game/protocol";
import type { Context } from "../../context.ts";
import { badge } from "../atoms/badge.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { form } from "../atoms/form.ts";
import { holdReveal } from "../molecules/holdReveal.ts";

export function discussView({ t, view, whispers, send }: Context): HTMLElement {
  const { me, players } = view;
  const rivals = players.filter((p) => p.id !== me.id);

  const composer = rivals.length > 0 && form("panel stack", (data, node) => {
    const to = Number(data.get("to"));
    const text = String(data.get("text") ?? "").trim();
    if (!text) return;
    send({ type: "whisper", to, text });
    const input = node.querySelector<HTMLInputElement>('[name="text"]');
    if (input) input.value = "";
  },
    el("label", { class: "field" }, t.phone.discuss.whisperTo,
      el("select", { name: "to", "data-testid": "select-to" },
        ...rivals.map((p) => el("option", { value: p.id }, p.name)),
      ),
    ),
    el("input", {
      name: "text", maxLength: MAX_WHISPER_LEN, placeholder: t.phone.discuss.whisperPlaceholder,
      autocomplete: "off", "data-testid": "whisper-text",
    }),
    button({ testid: "whisper-send", type: "submit" }, t.phone.discuss.sendWhisper),
  );

  const inbox = holdReveal(
    "secret-whispers",
    t.phone.discuss.inboxTitle(whispers.length),
    t.phone.discuss.hide,
    whispers.length === 0
      ? el("p", { class: "hint" }, t.phone.discuss.inboxEmpty)
      : el("ul", { class: "list" }, ...whispers.map((w) =>
        el("li", { class: "list-row stack-tight" },
          el("strong", {}, w.fromName),
          el("span", { class: "wrap-text" }, w.text),
        ))),
  );

  return el("section", { class: "view-shell", "data-testid": "discuss-view" },
    el("h1", {}, t.phone.discuss.heading),
    el("p", { class: "hint" }, t.phone.discuss.hint),
    composer,
    inbox,
    el("div", { class: "row" },
      me.ready ? badge(t.common.ready, "good") : badge(t.common.waiting),
    ),
    me.ready
      ? button({ testid: "unready", onclick: () => send({ type: "unready" }) }, t.phone.discuss.unreadyBtn)
      : button({ testid: "ready", variant: "primary", onclick: () => send({ type: "ready" }) }, t.phone.discuss.readyBtn),
  );
}
