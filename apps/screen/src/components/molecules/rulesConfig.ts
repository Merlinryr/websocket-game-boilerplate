import type { GameConfig, Link, Messages } from "@game/protocol";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

const TURN_OPTIONS = [0, 15, 30, 60] as const;

export function rulesConfig(send: Link["send"]) {
  let current: GameConfig = { rounds: 3, turnSeconds: 0 };
  const summary = el("summary", {}, "Match settings");
  const roundsLabel = el("span", { class: "muted" });
  const roundsValue = el("strong", { "data-testid": "config-rounds-value" });
  const dec = button("-", "config-rounds-dec", () => send({ type: "configure", config: { rounds: Math.max(1, current.rounds - 1) } }));
  const inc = button("+", "config-rounds-inc", () => send({ type: "configure", config: { rounds: Math.min(10, current.rounds + 1) } }));
  const turnLabel = el("span", { class: "muted" });
  const turnBtns = TURN_OPTIONS.map((seconds) =>
    button(`${seconds}s`, `config-turn-${seconds}`, () => send({ type: "configure", config: { turnSeconds: seconds } })),
  );
  const node = el("details", { class: "rules-config", "data-testid": "rules-config" }, [
    summary,
    el("div", { class: "config-body" }, [
      el("div", { class: "row" }, [roundsLabel, dec, roundsValue, inc]),
      el("div", { class: "row" }, [turnLabel, ...turnBtns]),
    ]),
  ]);

  return {
    update(t: Messages, config: GameConfig) {
      current = config;
      summary.textContent = t.screen.rulesTitle;
      roundsLabel.textContent = t.screen.roundsLabel;
      roundsValue.textContent = String(config.rounds);
      dec.disabled = config.rounds <= 1;
      inc.disabled = config.rounds >= 10;
      turnLabel.textContent = t.screen.turnSecondsLabel;
      TURN_OPTIONS.forEach((seconds, i) => {
        const btn = turnBtns[i]!;
        btn.textContent = seconds === 0 ? t.screen.untimed : t.screen.seconds(seconds);
        btn.setAttribute("aria-pressed", String(config.turnSeconds === seconds));
      });
      return node;
    },
  };
}
