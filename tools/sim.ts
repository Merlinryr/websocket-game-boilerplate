import { parseArgs } from "node:util";
import { BOT_KINDS, CHOICES, MAX_PLAYERS, MIN_PLAYERS, playBotGame, type GameStats } from "@game/rules";
import { NAMES } from "./console.ts";

const { values: { players, bots, seed }, positionals: [count = "1000"] } = parseArgs({
  allowPositionals: true,
  options: {
    players: { type: "string", default: "3" },
    bots: { type: "string", default: "mixed" },
    seed: { type: "string", default: "1" },
  },
});

const games = Number(count);
const allSizes = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i);
const sizes = allSizes.filter((size) => players === "all" || players === String(size));
const kinds = BOT_KINDS.filter((kind) => bots === "mixed" || bots === kind);
if (!(Number.isInteger(games) && games > 0) || !sizes.length || !kinds.length || !Number.isInteger(Number(seed))) {
  console.error(`Write: node tools/sim.ts [1000] [--players ${allSizes.join("|")}|all] [--bots ${BOT_KINDS.join("|")}|mixed] [--seed 1]`);
  process.exit(1);
}

const pct = (part: number, whole: number) => `${(whole ? (100 * part) / whole : 0).toFixed(1)}%`;

for (const size of sizes) {
  const started = performance.now();
  const all: GameStats[] = Array.from({ length: games }, (_, game) =>
    playBotGame(NAMES.slice(0, size), Number(seed) + game, Array.from({ length: size }, (_, id) => kinds[(id + game) % kinds.length]!)).stats);
  const elapsed = Math.max(1, Math.round(performance.now() - started));

  const totalPicks = all.reduce((sum, s) => sum + s.choices.low + s.choices.mid + s.choices.high, 0);
  const clashes = all.reduce((sum, s) => sum + s.clashes, 0);
  const scoreSum = all.reduce((sum, s) => sum + s.totalScore, 0);
  const bonusSum = all.reduce((sum, s) => sum + s.totalSecretBonus, 0);
  const gps = Math.round((games * 1000) / elapsed);

  console.log(`
${games} games, ${size} players, ${bots} bots, ${elapsed} ms (${gps} games/s)
  Clashes               ${clashes} (${pct(clashes, totalPicks)} of picks)
  Avg score / bonus     ${(scoreSum / games).toFixed(2)} public / ${(bonusSum / games).toFixed(2)} secret
  Choices               ${CHOICES.map((c) => `${c} ${pct(all.reduce((s, g) => s + g.choices[c], 0), totalPicks)}`).join(" · ")}`);
}
