import { apply, newGame } from "./engine.ts";
import { createRng, type Rng } from "./random.ts";
import { CHOICES, DEFAULT_CONFIG, type BotKind, type Choice, type Command, type GameConfig, type PlayerId, type PlayerView, type State } from "./types.ts";
import { viewFor } from "./view.ts";

export type GameStats = {
  players: number;
  rounds: number;
  winners: PlayerId[];
  choices: Record<Choice, number>;
  clashes: number;
  totalScore: number;
  totalSecretBonus: number;
};

function pickChoice(kind: BotKind, rng: Rng): Choice {
  const roll = rng();
  if (kind === "bold") return roll < 0.65 ? "high" : roll < 0.9 ? "mid" : "low";
  if (kind === "cautious") return roll < 0.6 ? "low" : roll < 0.9 ? "mid" : "high";
  return CHOICES[Math.floor(roll * CHOICES.length)]!;
}

/** Reads only `PlayerView` so bots cannot see hidden choices or future dice. */
export function chooseBotCommand(view: PlayerView, rng: Rng, kind: BotKind = "random"): Command | null {
  const { me, phase } = view;
  if (me.ready) return null;
  switch (phase.at) {
    case "discuss": return { type: "ready" };
    case "choose": return me.choice ? { type: "ready" } : { type: "choose", choice: pickChoice(kind, rng) };
    case "over": return null;
  }
}

/** Safe defaults for an absent human player. */
export function chooseIdleCommand(view: PlayerView, _rng: Rng): Command | null {
  const { me, phase } = view;
  if (me.ready) return null;
  switch (phase.at) {
    case "discuss": return { type: "ready" };
    case "choose": return me.choice ? { type: "ready" } : { type: "choose", choice: "low" };
    case "over": return null;
  }
}

export function playBotGame(
  names: string[],
  seed: number,
  kinds: BotKind[] = names.map(() => "random"),
  config: GameConfig = DEFAULT_CONFIG,
): { state: State; stats: GameStats } {
  const rng = createRng(seed);
  let state = newGame(names, seed, config);
  const choices: Record<Choice, number> = { low: 0, mid: 0, high: 0 };
  let clashes = 0;

  while (state.phase.at !== "over") {
    for (const player of state.players) {
      const command = chooseBotCommand(viewFor(state, player.id), rng, kinds[player.id] ?? "random");
      if (!command) continue;
      const step = apply(state, player.id, command);
      if ("refused" in step) throw new Error(step.refused);
      state = step.state;
      for (const event of step.events) {
        if (event.type !== "reveal") continue;
        for (const entry of event.entries) {
          choices[entry.choice] += 1;
          if (entry.clashed) clashes += 1;
        }
      }
      if (state.phase.at === "over") break;
    }
  }

  return {
    state,
    stats: {
      players: state.players.length,
      rounds: state.round,
      winners: [...state.phase.winners],
      choices,
      clashes,
      totalScore: state.players.reduce((sum, p) => sum + p.score, 0),
      totalSecretBonus: state.players.reduce((sum, p) => sum + p.secretBonus, 0),
    },
  };
}
