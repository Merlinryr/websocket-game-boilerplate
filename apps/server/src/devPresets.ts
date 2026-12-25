import { readdirSync, readFileSync } from "node:fs";
import type { DevPresetInfo } from "@game/protocol";
import { apply, DEFAULT_CONFIG, expire, newGame, parseRuleCommand, type GameConfig, type State } from "@game/rules";

const SCENARIOS = new URL("../../../scenarios/", import.meta.url);
const SCENARIO_PREFIX = "scenario:";
const SEATS = ["ana", "ben", "chloe", "dan", "eve", "finn"];

const PRESETS: (DevPresetInfo & { script: string[] })[] = [
  { id: "discuss", label: "Round 1 Discuss (whispers)", script: [] },
  { id: "choose", label: "Round 1 Choose (secret picks)", script: ["expire"] },
  {
    id: "final-round",
    label: "Round 3 Choose (final round)",
    script: ["expire", "expire", "expire", "expire", "expire"],
  },
  {
    id: "timed",
    label: "Timed Choose (30s clock)",
    script: ["config rounds=3 turn=30", "expire"],
  },
  {
    id: "game-over",
    label: "Game Over (secret bonus reveal)",
    script: ["config rounds=2 turn=0", "expire", "expire", "expire", "expire"],
  },
];

export const DEV_PRESETS: DevPresetInfo[] = PRESETS.map(({ id, label }) => ({ id, label }));

export const listScenarios = (dir: string | URL = SCENARIOS): string[] =>
  readdirSync(dir).filter((file) => file.endsWith(".txt")).map((file) => file.slice(0, -4)).sort();

/** `seatNames`: 2 to 6 names, humans first. Strips fixed dice and reseeds with `seed`. */
export function buildPresetState(presetId: string, seatNames: string[], seed: number): State {
  const state = presetId.startsWith(SCENARIO_PREFIX)
    ? replayScenario(presetId.slice(SCENARIO_PREFIX.length), seatNames)
    : replayPreset(presetId, seatNames, seed);
  return { ...state, fixed: [], rng: seed };
}

function parseConfigLine(line: string): GameConfig | undefined {
  const match = /^config(?:\s+rounds=(\d+))?(?:\s+turn=(\d+))?$/.exec(line);
  if (!match) return undefined;
  return {
    rounds: match[1] ? Number(match[1]) : DEFAULT_CONFIG.rounds,
    turnSeconds: match[2] ? Number(match[2]) : DEFAULT_CONFIG.turnSeconds,
  };
}

function replayPreset(presetId: string, names: string[], seed: number): State {
  const preset = PRESETS.find(({ id }) => id === presetId);
  if (!preset) throw new Error("Unknown preset");
  const first = preset.script[0];
  const cfg = first ? parseConfigLine(first) : undefined;
  const lines = cfg ? preset.script.slice(1) : preset.script;
  return lines.reduce(replayLine, newGame(names, seed, cfg ?? DEFAULT_CONFIG));
}

function replayScenario(name: string, seatNames: string[]): State {
  if (!listScenarios().includes(name)) throw new Error("Unknown scenario");
  const [start, ...rest] = readFileSync(new URL(`${name}.txt`, SCENARIOS), "utf8").split("\n")
    .map((line) => line.replace(/#.*/, "").trim().toLowerCase())
    .filter((line) => line && !line.startsWith("expect"));
  const [, count, seed, rounds, turn] = /^new (\d) (-?\d+)(?: rounds=(\d+))?(?: turn=(\d+))?$/.exec(start ?? "") ?? [];
  if (!count) throw new Error("The scenario must start with: new <players> <seed> [rounds=<n>] [turn=<n>]");
  const config: GameConfig = {
    rounds: rounds ? Number(rounds) : DEFAULT_CONFIG.rounds,
    turnSeconds: turn ? Number(turn) : DEFAULT_CONFIG.turnSeconds,
  };
  const names = SEATS.slice(0, Number(count)).map((seat, id) => seatNames[id] ?? seat);
  return rest.reduce(replayLine, newGame(names, Number(seed), config));
}

function replayLine(state: State, line: string): State {
  const [first = "", verb = "", ...args] = line.split(/\s+/);
  switch (first) {
    case "dice": return { ...state, fixed: [verb, ...args].filter(Boolean).map(Number) };
    case "expire": return expire(state).state;
    case "ready": return readyAll(state);
  }
  const seat = SEATS.indexOf(first);
  const step = apply(state, seat, parseRuleCommand(verb, args));
  if ("refused" in step) throw new Error(`${line}: ${step.refused}`);
  return step.state;
}

function readyAll(start: State): State {
  let state = start;
  for (const { id } of start.players) {
    const step = apply(state, id, { type: "ready" });
    if ("state" in step) state = step.state;
    if (state.phase.at !== start.phase.at || state.round !== start.round) return state;
  }
  throw new Error(`"ready" cannot end ${start.phase.at}`);
}
