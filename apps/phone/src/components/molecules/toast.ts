import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

export function toast(testid: string, role: "status" | "alert") {
  const node = el("div", { class: "toast panel", role, "data-testid": testid });
  const clear = () => node.replaceChildren();
  return {
    node,
    show(lines: string[], dismissLabel: string) {
      node.replaceChildren(
        el("div", {}, ...lines.map((line) => el("p", {}, line))),
        button({ testid: `${testid}-dismiss`, variant: "ghost", label: dismissLabel, onclick: clear }, "✕"),
      );
    },
  };
}
