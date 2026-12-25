import type { Messages } from "@game/protocol";
import { startSound, toggleSound } from "@game/ui";
import { button } from "../atoms/button.ts";

export function soundToggle() {
  const node = button({ testid: "sound-toggle", onclick: toggleSound });
  startSound((status) => {
    node.textContent = status === "on" ? "SFX" : "MUTE";
    node.setAttribute("aria-pressed", String(status === "on"));
  });
  return { node, update: (t: Messages) => node.setAttribute("aria-label", t.soundLabel) };
}
