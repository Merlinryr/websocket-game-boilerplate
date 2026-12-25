import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameEvent } from "@game/rules";
import { diceOf, maskDice } from "./rolls.ts";

const REVEAL: GameEvent = {
  type: "reveal",
  round: 1,
  entries: [
    { player: 0, choice: "high", base: 1, clashed: true, die: 6, total: 7 },
    { player: 1, choice: "low", base: 2, clashed: false, die: 4, total: 6 },
  ],
};

test("diceOf finds owners for reveal events only", () => {
  assert.deepEqual(diceOf(REVEAL), { kind: "reveal", owners: [0, 1] });
  assert.equal(diceOf({ type: "round", round: 2 }), undefined);
});

test("maskDice hides pending dice while keeping already-rolled dice", () => {
  assert.deepEqual(maskDice([REVEAL], []), [REVEAL]);
  const partial = maskDice([REVEAL], [0])[0];
  assert.ok(partial?.type === "reveal");
  assert.deepEqual(partial.entries.map(({ player, die, total }) => [player, die, total]), [
    [0, 0, 1],
    [1, 4, 6],
  ]);
  const all = maskDice([REVEAL], [0, 1])[0];
  assert.ok(all?.type === "reveal");
  assert.deepEqual(all.entries.map(({ player, die, total }) => [player, die, total]), [
    [0, 0, 1],
    [1, 0, 2],
  ]);
});
