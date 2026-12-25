import { readFileSync } from "node:fs";
import {
  apply, chooseBotCommand, createRng, DEFAULT_CONFIG, expire, newGame, parseRuleCommand, viewFor,
  type BotKind, type GameConfig, type GameEvent, type GameView, type State,
} from "@game/rules";

export const NAMES = ["ana", "ben", "chloe", "dan", "eve", "finn"];
export const SCENARIOS = new URL("../scenarios/", import.meta.url);

export const HELP = `Player commands (prefix with seat name in offline mode, e.g. "ana ready"):
  choose <low|mid|high>                      pick your secret option
  ready                                      confirm ready for this phase
  unready                                    cancel ready
Commands of the table:
  dice <d1> <d2> ...                         queue fixed d6 rolls
  expire                                     end the current phase now
  view <screen|name>                         inspect what a viewer can see
  playas <name|all>                          restrict output to one seat
  bot <name> [random|bold|cautious]          hand a seat to a bot
  expect <check>                             assert state (phase, round, winners, <name> <score> [secret=<n>])
  help · quit`;

export type Session = {
  state: State;
  rng: () => number;
  log: string[];
  as?: number;
  bots: Map<number, BotKind>;
  onEvent?: (event: GameEvent) => void;
};

export function start(players = 3, seed = 1, config: GameConfig = DEFAULT_CONFIG): Session {
  return { state: newGame(NAMES.slice(0, players), seed, config), rng: createRng(seed), log: [], bots: new Map() };
}

export function load(name: string, onEvent?: (event: GameEvent) => void): Session {
  const lines = readFileSync(new URL(`${name}.txt`, SCENARIOS), "utf8").split("\n")
    .map((line) => line.replace(/#.*/, "").trim().toLowerCase())
    .filter(Boolean);
  const [first, ...rest] = lines;
  const [, count, seed, rounds, turn] = /^new (\d) (-?\d+)(?: rounds=(\d+))?(?: turn=(\d+))?$/.exec(first ?? "") ?? [];
  if (!count) throw new Error(`Scenario "${name}" must start with: new <players> <seed> [rounds=<n>] [turn=<n>]`);
  const config: GameConfig = {
    rounds: rounds ? Number(rounds) : DEFAULT_CONFIG.rounds,
    turnSeconds: turn ? Number(turn) : DEFAULT_CONFIG.turnSeconds,
  };
  const session = start(Number(count), Number(seed), config);
  session.onEvent = onEvent;
  for (const line of rest) run(session, line);
  return session;
}

const nameOf = (view: GameView, id: number) => view.players[id]?.name ?? `#${id}`;

export function describe(view: GameView, event: GameEvent): string {
  switch (event.type) {
    case "round": return `--- Round ${event.round} ---`;
    case "reveal":
      return event.entries
        .map((e) => `${nameOf(view, e.player)}: ${e.choice}${e.clashed ? " (clash)" : ""} base ${e.base} + d6 ${e.die} = ${e.total}`)
        .join(" | ");
    case "scored": return `Round winners: ${event.winners.map((id) => nameOf(view, id)).join(", ")}`;
    case "secretBonus": return `Secret bonus: +${event.bonus} for ${nameOf(view, event.player)}`;
    case "over": return `Game over. Winners: ${event.winners.map((id) => nameOf(view, id)).join(", ")}`;
  }
}

export function showView(view: GameView): string {
  const head = view.phase.at === "over"
    ? `Game over — winners: ${view.phase.winners.map((id) => nameOf(view, id)).join(", ")}`
    : `Round ${view.round}/${view.config.rounds}, ${view.phase.at}`;
  const rows = view.players.map((p) => {
    const bonus = p.secretBonus !== undefined ? ` + ${p.secretBonus} secret` : "";
    const state = view.phase.at === "over" ? "" : p.ready ? " [ready]" : "";
    return `  ${p.name}: ${p.score}${bonus}${state}`;
  });
  if (view.viewer !== "screen") {
    const mine = view.me.choice ? ` · choice=${view.me.choice}` : "";
    rows.push(`  You: ${view.me.score} pts, ${view.me.secretBonus} secret${mine}`);
  }
  return [head, ...rows].join("\n");
}

function checkExpect(state: State, args: string[]) {
  const [subject, value, extra] = args;
  if (!subject || !value) throw new Error("Write: expect <phase|round|winners|name> <value>");
  if (subject === "phase") {
    if (state.phase.at !== value) throw new Error(`Expected phase ${value}, got ${state.phase.at}`);
    return;
  }
  if (subject === "round") {
    if (state.round !== Number(value)) throw new Error(`Expected round ${value}, got ${state.round}`);
    return;
  }
  if (subject === "winners") {
    if (state.phase.at !== "over") throw new Error("Game is not over yet");
    const got = state.phase.winners.map((id) => state.players[id]!.name).join(",");
    if (got !== value) throw new Error(`Expected winners ${value}, got ${got}`);
    return;
  }
  const player = state.players.find((p) => p.name === subject);
  if (!player) throw new Error(`Unknown player "${subject}"`);
  if (player.score !== Number(value)) throw new Error(`Expected ${subject} score ${value}, got ${player.score}`);
  if (extra?.startsWith("secret=")) {
    const want = Number(extra.slice(7));
    if (player.secretBonus !== want) throw new Error(`Expected ${subject} secret=${want}, got ${player.secretBonus}`);
  }
}

function advanceBots(session: Session, lines: string[]) {
  for (let steps = 0; steps < 200 && session.state.phase.at !== "over"; steps++) {
    let moved = false;
    for (const [id, kind] of session.bots) {
      const command = chooseBotCommand(viewFor(session.state, id), session.rng, kind);
      if (!command) continue;
      const step = apply(session.state, id, command);
      if ("refused" in step) continue;
      session.state = step.state;
      const text = `${session.state.players[id]!.name} ${command.type === "choose" ? `choose ${command.choice}` : command.type}`;
      session.log.push(text);
      for (const event of step.events) {
        session.onEvent?.(event);
        lines.push(describe(viewFor(session.state, session.as ?? "screen"), event));
      }
      moved = true;
      break;
    }
    if (!moved) break;
  }
}

export function run(session: Session, raw: string, quiet = false): string {
  const line = raw.replace(/#.*/, "").trim().toLowerCase();
  if (!line) return showView(viewFor(session.state, session.as ?? "screen"));
  const [first = "", verb = "", ...args] = line.split(/\s+/);
  const out: string[] = [];

  switch (first) {
    case "help": return HELP;
    case "dice":
      session.state = { ...session.state, fixed: [verb, ...args].filter(Boolean).map(Number) };
      session.log.push(line);
      return quiet ? "" : `Queued dice: ${session.state.fixed.join(", ")}`;
    case "expire": {
      const step = expire(session.state);
      session.state = step.state;
      session.log.push(line);
      for (const event of step.events) {
        session.onEvent?.(event);
        out.push(describe(viewFor(session.state, session.as ?? "screen"), event));
      }
      break;
    }
    case "ready": {
      let state = session.state;
      const startKey = `${state.round}:${state.phase.at}`;
      for (const { id } of state.players) {
        const step = apply(state, id, { type: "ready" });
        if ("state" in step) {
          state = step.state;
          for (const event of step.events) {
            session.onEvent?.(event);
            out.push(describe(viewFor(state, session.as ?? "screen"), event));
          }
        }
        if (`${state.round}:${state.phase.at}` !== startKey) break;
      }
      session.state = state;
      session.log.push(line);
      break;
    }
    case "view":
      if (verb === "screen") return showView(viewFor(session.state, "screen"));
      {
        const id = session.state.players.findIndex((p) => p.name === verb);
        if (id < 0) throw new Error(`Unknown viewer "${verb}"`);
        return showView(viewFor(session.state, id));
      }
    case "playas":
      if (verb === "all") session.as = undefined;
      else {
        const id = session.state.players.findIndex((p) => p.name === verb);
        if (id < 0) throw new Error(`Unknown player "${verb}"`);
        session.as = id;
      }
      return quiet ? "" : showView(viewFor(session.state, session.as ?? "screen"));
    case "bot": {
      const id = session.state.players.findIndex((p) => p.name === verb);
      if (id < 0) throw new Error(`Unknown player "${verb}"`);
      const kind = (args[0] ?? "random") as BotKind;
      session.bots.set(id, kind);
      advanceBots(session, out);
      return out.join("\n");
    }
    case "expect":
      checkExpect(session.state, [verb, ...args]);
      return "";
    default: {
      const id = session.state.players.findIndex((p) => p.name === first);
      if (id < 0) throw new Error(`Unknown command "${first}"`);
      const step = apply(session.state, id, parseRuleCommand(verb, args));
      if ("refused" in step) throw new Error(`${line}: ${step.refused}`);
      session.state = step.state;
      session.log.push(line);
      for (const event of step.events) {
        session.onEvent?.(event);
        out.push(describe(viewFor(session.state, session.as ?? "screen"), event));
      }
    }
  }
  advanceBots(session, out);
  return quiet ? "" : out.join("\n") || showView(viewFor(session.state, session.as ?? "screen"));
}
