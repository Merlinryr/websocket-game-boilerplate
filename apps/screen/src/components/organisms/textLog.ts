import type { Messages } from "@game/protocol";
import { el } from "../atoms/el.ts";

export function textLog(interactive: boolean) {
  const heading = el("h2", {}, "Log");
  const list = el("ol", { class: "log", tabindex: interactive && 0, "aria-label": "Game log", "data-testid": "log" });
  return {
    node: el("section", { class: "panel logbook" }, [heading, list]),
    updateLabels(t: Messages) {
      heading.textContent = t.screen.logTitle;
      list.setAttribute("aria-label", t.screen.logAria);
    },
    add(lines: string[]) {
      list.append(...lines.map((line) => el("li", {}, line)));
      list.scrollTop = list.scrollHeight;
    },
    replace(lines: string[]) {
      list.replaceChildren(...lines.map((line) => el("li", {}, line)));
      list.scrollTop = list.scrollHeight;
    },
    clear: () => list.replaceChildren(),
  };
}
