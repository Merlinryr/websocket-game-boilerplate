import type { Link, TimerMode } from "@game/protocol";
import { playSound, SOUNDS, type SoundName } from "@game/ui";
import type { ViewMessage } from "../../screen.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

const MODES: Record<TimerMode, string> = { normal: "Normal", fast: "Fast", frozen: "Frozen" };

/** Dev-only panel: mount only inside `if (import.meta.env.DEV)` or from `table.ts`. */
export function devPanel(send: Link["send"], title = "Dev Lab — 1-Phone Tester", getSnapshot?: () => unknown) {
  const modes = (Object.keys(MODES) as TimerMode[]).map((timerMode) =>
    button(MODES[timerMode], `timer-${timerMode}`, () => send({ type: "dev_action", action: "setTimerMode", timerMode })));
  const steps = el("div", { class: "row" });
  const scenarios = el("select", { "aria-label": "Scenario", "data-testid": "scenario" });
  const snapshot = el("pre", { class: "dev-snapshot", "data-testid": "dev-snapshot", hidden: true });
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  const copyBtn = getSnapshot && button("Copy Debug Snapshot", "dev-copy", () => {
    const json = JSON.stringify(getSnapshot(), null, 2);
    snapshot.textContent = json;
    snapshot.hidden = false;
    navigator.clipboard?.writeText(json).catch(() => {});
    clearTimeout(copyTimer);
    copyBtn!.textContent = "Copied";
    copyTimer = setTimeout(() => { copyBtn!.textContent = "Copy Debug Snapshot"; }, 1500);
  });

  const node = el("details", { class: "dev panel", "data-testid": "dev-panel" }, [
    el("summary", {}, title),
    el("div", { class: "row" }, [
      button("Fill Bots & Start", "dev-fill", () => send({ type: "dev_action", action: "fillAndStart" }), { class: "btn-primary" }),
      button("Send Bot Whisper to Seat 0", "dev-whisper", () => send({ type: "dev_action", action: "botWhisper" })),
      button("New Room", "dev-reset", () => send({ type: "dev_action", action: "resetRoom" })),
      copyBtn,
    ]),
    snapshot,
    el("h3", {}, "Timer Mode"),
    el("div", { class: "row" }, [...modes, button("Expire Step Now", "dev-expire", () => send({ type: "dev_action", action: "expireNow" }))]),
    el("h3", {}, "Jump to Any Step"),
    steps,
    el("div", { class: "row" }, [
      scenarios,
      button("Load Scenario", "dev-scenario", () => { if (scenarios.value) send({ type: "dev_jump", preset: `scenario:${scenarios.value}` }); }),
    ]),
    el("h3", {}, "Sounds"),
    el("div", { class: "row" }, (Object.keys(SOUNDS) as SoundName[]).map((name) => button(name, `sound-${name}`, () => playSound(name)))),
  ]);

  return {
    node,
    update({ timerMode, devPresets, scenarios: names }: ViewMessage) {
      if (timerMode) for (const mode of modes) mode.setAttribute("aria-pressed", String(mode.dataset.testid === `timer-${timerMode}`));
      if (devPresets && !steps.childElementCount) {
        steps.append(...devPresets.map(({ id, label }) => button(label, `jump-${id}`, () => send({ type: "dev_jump", preset: id }))));
      }
      if (names && !scenarios.length) scenarios.append(...names.map((name) => el("option", { value: name }, name)));
    },
  };
}
