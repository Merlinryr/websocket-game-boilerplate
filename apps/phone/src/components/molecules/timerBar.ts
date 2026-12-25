import type { LinkStatus, Messages } from "@game/protocol";
import { formatCountdown } from "../../utils/format.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

type Update = { t: Messages; label: string; link: LinkStatus; paused: boolean; leftMs?: number };

function write(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

const linkText = (t: Messages, link: LinkStatus) => (link === "open" ? "" : t.link[link]);

export function timerBar(onReconnect?: () => void) {
  const phase = el("strong", { class: "phase", role: "status", "data-testid": "phase" });
  const state = el("span", { class: "link-status badge badge-warn", role: "status", "data-testid": "link-status" });
  const reconnect = button({ testid: "reconnect-btn", onclick: onReconnect }, "");
  reconnect.hidden = true;
  const clock = el("span", { class: "clock", role: "timer", "data-testid": "timer" });
  return {
    node: el("div", { class: "timer-bar" }, phase, state, reconnect, clock),
    update({ t, label, link, paused, leftMs }: Update) {
      write(phase, label);
      const text = linkText(t, link) || (paused ? t.link.paused : "");
      write(state, text);
      state.hidden = !text;
      write(reconnect, t.link.reconnect);
      reconnect.hidden = !onReconnect || link !== "reconnecting";
      write(clock, leftMs === undefined ? "" : formatCountdown(leftMs));
    },
  };
}
