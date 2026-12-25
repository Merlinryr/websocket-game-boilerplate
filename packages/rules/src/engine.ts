import { draw } from "./random.ts";
import {
  DEFAULT_CONFIG, MAX_PLAYERS, MIN_PLAYERS,
  type Choice, type Command, type GameConfig, type GameEvent, type Player, type PlayerId, type Refusal, type RevealEntry, type RuleErrorCode,
  type RuleErrorParams, type Score, type State, type Step,
} from "./types.ts";

const BASE_VALUE: Record<Choice, number> = { low: 2, mid: 3, high: 5 };

const refuse = (code: RuleErrorCode, refused: string, params?: RuleErrorParams): Refusal =>
  params ? { refused, code, params } : { refused, code };

function cloneState(state: State): State {
  return {
    ...state,
    config: { ...state.config },
    phase: state.phase.at === "over" ? { at: "over", winners: [...state.phase.winners] } : { ...state.phase },
    players: state.players.map((player) => ({ ...player })),
    ...(state.inactive && { inactive: [...state.inactive] }),
    fixed: [...state.fixed],
  };
}

export function configValid(config: GameConfig): boolean {
  return (
    Number.isSafeInteger(config.rounds) && config.rounds >= 1 && config.rounds <= 10 &&
    Number.isSafeInteger(config.turnSeconds) && config.turnSeconds >= 0 && config.turnSeconds <= 120
  );
}

export function newGame(names: string[], seed: number, config: GameConfig = DEFAULT_CONFIG): State {
  if (names.length < MIN_PLAYERS || names.length > MAX_PLAYERS) {
    throw new RangeError(`Expected ${MIN_PLAYERS} to ${MAX_PLAYERS} players, got ${names.length}`);
  }
  if (!configValid(config)) throw new RangeError("Invalid game config");
  return {
    config: { ...config },
    round: 1,
    phase: { at: "discuss" },
    players: names.map((name, id): Player => ({ id, name, score: 0, secretBonus: 0, ready: false })),
    rng: seed,
    fixed: [],
  };
}

function advance(state: State): Step {
  if (state.phase.at === "discuss") {
    for (const player of state.players) player.ready = false;
    state.phase = { at: "choose" };
    return { state, events: [] };
  }
  if (state.phase.at === "over") return { state, events: [] };

  const chosen = state.players.map((player) => ({ player, choice: player.choice ?? "low" }));
  const highCount = chosen.filter(({ choice }) => choice === "high").length;
  const entries: RevealEntry[] = chosen.map(({ player, choice }) => {
    const clashed = choice === "high" && highCount >= 2;
    const base = clashed ? 1 : BASE_VALUE[choice];
    const die = draw(state, 6);
    return { player: player.id, choice, base, clashed, die, total: base + die };
  });

  const maxTotal = Math.max(...entries.map((entry) => entry.total));
  const roundWinners = entries.filter((entry) => entry.total === maxTotal).map((entry) => entry.player);
  const gains = entries.map((entry) => {
    const points = roundWinners.includes(entry.player) ? 2 : entry.clashed ? 0 : 1;
    state.players[entry.player]!.score += points;
    return { player: entry.player, points };
  });

  const events: GameEvent[] = [
    { type: "reveal", round: state.round, entries },
    { type: "scored", round: state.round, winners: roundWinners, gains },
  ];

  for (const { player, choice } of chosen) {
    if (choice !== "low") continue;
    player.secretBonus += 1;
    events.push({ type: "secretBonus", player: player.id, bonus: 1 });
  }

  if (state.round < state.config.rounds) {
    state.round += 1;
    for (const player of state.players) {
      delete player.choice;
      player.ready = false;
    }
    state.phase = { at: "discuss" };
    events.push({ type: "round", round: state.round });
  } else {
    const scores: Score[] = state.players.map(({ id, score, secretBonus }) => ({
      player: id, score, secretBonus, total: score + secretBonus,
    }));
    const best = Math.max(...scores.map((entry) => entry.total));
    const winners = scores.filter((entry) => entry.total === best).map((entry) => entry.player);
    state.phase = { at: "over", winners };
    events.push({ type: "over", winners, scores });
  }
  return { state, events };
}

export function apply(input: State, from: PlayerId, command: Command): Step | Refusal {
  if (input.phase.at === "over") return refuse("gameOver", "The game is over");
  const target = input.players[from];
  if (!target) return refuse("unknownPlayer", "Unknown player");

  const state = cloneState(input);
  const player = state.players[from]!;

  switch (command.type) {
    case "choose":
      if (state.phase.at !== "choose") return refuse("chooseOnlyInChoose", "You can choose only during the Choose phase");
      player.choice = command.choice;
      player.ready = false;
      return { state, events: [] };
    case "ready":
      if (player.ready) return refuse("alreadyReady", "You are already ready");
      if (state.phase.at === "choose" && !player.choice) return refuse("chooseFirst", "Pick a choice first");
      player.ready = true;
      return state.players.every((entry) => entry.ready) ? advance(state) : { state, events: [] };
    case "unready":
      player.ready = false;
      return { state, events: [] };
  }
}

export function expire(input: State): Step {
  if (input.phase.at === "over") return { state: cloneState(input), events: [] };
  return advance(cloneState(input));
}
