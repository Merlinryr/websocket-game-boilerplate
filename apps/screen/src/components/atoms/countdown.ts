import { formatCountdown } from "../../utils/format.ts";
import { el } from "./el.ts";

export function countdown() {
  const node = el("span", { class: "countdown", role: "timer", "data-testid": "countdown" });
  let end: number | undefined;
  const draw = () => { if (end !== undefined) node.textContent = formatCountdown(end - Date.now()); };
  setInterval(draw, 250);
  return {
    node,
    run(ms: number) {
      end = Date.now() + ms;
      draw();
    },
    hold(text: string) {
      end = undefined;
      node.textContent = text;
    },
  };
}
