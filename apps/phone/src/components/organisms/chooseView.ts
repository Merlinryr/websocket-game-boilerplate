import { CHOICES } from "@game/protocol";
import type { Context } from "../../context.ts";
import { badge } from "../atoms/badge.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { holdReveal } from "../molecules/holdReveal.ts";

export function chooseView({ t, view, send }: Context): HTMLElement {
  const { me } = view;
  const vault = holdReveal(
    "secret-status",
    t.phone.choose.vaultTitle,
    t.phone.discuss.hide,
    el("p", {}, t.phone.choose.vaultBody(me.secretBonus)),
  );

  return el("section", { class: "view-shell", "data-testid": "choose-view" },
    el("h1", {}, t.phone.choose.heading),
    el("p", { class: "hint" }, t.phone.choose.hint),
    el("div", { class: "stack" },
      ...CHOICES.map((choice) =>
        button({
          testid: `choice-${choice}`,
          pressed: me.choice === choice,
          class: "choice-btn",
          onclick: () => send({ type: "choose", choice }),
        },
          el("strong", {}, t.choices[choice].label),
          el("span", { class: "hint" }, t.choices[choice].hint),
        )),
    ),
    me.choice && el("p", { class: "hint" }, t.phone.choose.selected(t.choices[me.choice].label)),
    vault,
    el("div", { class: "row" },
      me.ready ? badge(t.common.ready, "good") : badge(t.common.waiting),
    ),
    me.ready
      ? button({ testid: "choose-unready", onclick: () => send({ type: "unready" }) }, t.phone.choose.unreadyBtn)
      : button({ testid: "choose-ready", variant: "primary", disabled: !me.choice, onclick: () => send({ type: "ready" }) }, t.phone.choose.readyBtn),
  );
}
