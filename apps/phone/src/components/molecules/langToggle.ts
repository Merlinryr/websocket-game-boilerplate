import { LANGS, type Lang, type Messages } from "@game/protocol";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

export function langToggle(onSelect: (lang: Lang) => void) {
  const buttons = Object.fromEntries(
    LANGS.map((code) => [code, button({ testid: `lang-${code}`, onclick: () => onSelect(code) }, code.toUpperCase())]),
  ) as Record<Lang, HTMLButtonElement>;
  const node = el("div", { class: "row lang-toggle", role: "group", "data-testid": "lang-toggle" }, ...LANGS.map((code) => buttons[code]));
  return {
    node,
    update(lang: Lang, t: Messages) {
      node.setAttribute("aria-label", t.langToggleLabel);
      for (const code of LANGS) {
        const btn = buttons[code];
        btn.textContent = t.langNames[code];
        btn.setAttribute("aria-pressed", String(code === lang));
        btn.setAttribute("aria-label", `${t.langToggleLabel}: ${t.langNames[code]}`);
      }
    },
  };
}
