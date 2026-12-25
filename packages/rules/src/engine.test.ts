import assert from "node:assert/strict";
import { test } from "node:test";
import {
  apply, configValid, expire, filterEvents, newGame, parseRuleCommand, playBotGame, viewFor,
  type State,
} from "./index.ts";

function mustApply(state: State, from: number, command: Parameters<typeof apply>[2]) {
  const step = apply(state, from, command);
  assert.ok("state" in step, "refused" in step ? step.refused : "");
  return step;
}

test("configValid accepts legal configs and rejects invalid ones", () => {
  assert.equal(configValid({ rounds: 1, turnSeconds: 0 }), true);
  assert.equal(configValid({ rounds: 10, turnSeconds: 120 }), true);
  for (const bad of [
    { rounds: 0, turnSeconds: 0 },
    { rounds: 11, turnSeconds: 0 },
    { rounds: 1.5, turnSeconds: 0 },
    { rounds: 3, turnSeconds: -1 },
    { rounds: 3, turnSeconds: 121 },
  ]) assert.equal(configValid(bad), false);
  assert.throws(() => newGame(["Ana"], 1), /2 to 6/);
});

test("discuss -> choose -> reveal clash & secret bonus -> over", () => {
  let state = newGame(["Ana", "Ben", "Chloe"], 7, { rounds: 1, turnSeconds: 0 });
  state.fixed = [2, 5, 4];

  const early = apply(state, 0, { type: "choose", choice: "low" });
  assert.ok("refused" in early && early.code === "chooseOnlyInChoose");

  for (const id of [0, 1]) state = mustApply(state, id, { type: "ready" }).state;
  assert.equal(state.phase.at, "discuss");
  state = mustApply(state, 0, { type: "unready" }).state;
  assert.equal(state.players[0]!.ready, false);
  state = mustApply(state, 0, { type: "ready" }).state;
  state = mustApply(state, 2, { type: "ready" }).state;
  assert.equal(state.phase.at, "choose");

  const noChoice = apply(state, 0, { type: "ready" });
  assert.ok("refused" in noChoice && noChoice.code === "chooseFirst");

  state = mustApply(state, 0, { type: "choose", choice: "high" }).state;
  state = mustApply(state, 0, { type: "ready" }).state;
  // Changing choice clears ready.
  state = mustApply(state, 0, { type: "choose", choice: "high" }).state;
  assert.equal(state.players[0]!.ready, false);
  state = mustApply(state, 0, { type: "ready" }).state;
  state = mustApply(state, 1, { type: "choose", choice: "high" }).state;
  state = mustApply(state, 1, { type: "ready" }).state;
  state = mustApply(state, 2, { type: "choose", choice: "low" }).state;

  // Before resolution, nobody else sees choices.
  const screenBefore = viewFor(state, "screen");
  const anaBefore = viewFor(state, 0);
  assert.doesNotMatch(JSON.stringify(screenBefore), /choice|secretBonus|rng|fixed/);
  assert.equal(anaBefore.me.choice, "high");
  assert.doesNotMatch(JSON.stringify(anaBefore.players), /choice|secretBonus/);

  const step = mustApply(state, 2, { type: "ready" });
  const reveal = step.events.find((e) => e.type === "reveal")!;
  assert.ok(reveal.type === "reveal");
  // Ana and Ben clash on high -> base 1; Chloe low -> base 2.
  assert.deepEqual(reveal.entries.map((e) => [e.player, e.base, e.clashed, e.die, e.total]), [
    [0, 1, true, 2, 3],
    [1, 1, true, 5, 6],
    [2, 2, false, 4, 6],
  ]);

  const scored = step.events.find((e) => e.type === "scored")!;
  assert.ok(scored.type === "scored");
  assert.deepEqual(scored.winners, [1, 2]);
  // Ana clashed and lost -> 0; Ben and Chloe tied for win -> 2 each.
  assert.deepEqual(scored.gains, [
    { player: 0, points: 0 },
    { player: 1, points: 2 },
    { player: 2, points: 2 },
  ]);

  // Private bonus event is filtered strictly to Chloe.
  assert.equal(filterEvents(step.events, "screen").some((e) => e.type === "secretBonus"), false);
  assert.equal(filterEvents(step.events, 0).some((e) => e.type === "secretBonus"), false);
  assert.equal(filterEvents(step.events, 2).filter((e) => e.type === "secretBonus").length, 1);

  assert.equal(step.state.phase.at, "over");
  const screenOver = viewFor(step.state, "screen");
  assert.deepEqual(screenOver.players.map((p) => [p.score, p.secretBonus]), [[0, 0], [2, 0], [2, 1]]);
  assert.deepEqual(step.state.phase.winners, [2]);
});

test("expire defaults missing choices to low and keeps secretBonus hidden until game over", () => {
  let state = newGame(["Ana", "Ben"], 1, { rounds: 2, turnSeconds: 0 });
  state = expire(state).state;
  assert.equal(state.phase.at, "choose");
  const step = expire(state);
  assert.equal(step.state.round, 2);
  assert.equal(step.state.phase.at, "discuss");
  const view = viewFor(step.state, "screen");
  assert.ok(view.players.every((p) => !("secretBonus" in p)));
});

test("100 bot games leak no secrets through views", () => {
  for (let seed = 0; seed < 100; seed++) {
    const count = 2 + (seed % 5);
    const names = ["Ana", "Ben", "Chloe", "Dan", "Eve", "Finn"].slice(0, count);
    const { state } = playBotGame(names, seed);
    assert.equal(state.phase.at, "over");
    const screen = viewFor(state, "screen");
    assert.doesNotMatch(JSON.stringify(screen), /"(rng|fixed|choice)"/);
    for (let id = 0; id < count; id++) {
      const view = viewFor(state, id);
      assert.equal(view.me.id, id);
      assert.doesNotMatch(JSON.stringify(view.players), /"(rng|fixed|choice)"/);
    }
  }
});

test("parseRuleCommand handles valid and invalid commands", () => {
  assert.deepEqual(parseRuleCommand("choose", ["high"]), { type: "choose", choice: "high" });
  assert.deepEqual(parseRuleCommand("ready", []), { type: "ready" });
  assert.deepEqual(parseRuleCommand("unready", []), { type: "unready" });
  assert.throws(() => parseRuleCommand("choose", ["nope"]), /choose low\|mid\|high/);
  assert.throws(() => parseRuleCommand("dance", []), /Unknown command/);
});
