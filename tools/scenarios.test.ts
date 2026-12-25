import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load, run, SCENARIOS, start } from "./console.ts";

for (const file of readdirSync(SCENARIOS)) {
  test(`scenario ${file}`, () => void load(file.replace(/\.txt$/, "")));
}

test("wrong expect fails without mutating state", () => {
  const session = load("example-round");
  const { state } = session;
  assert.throws(() => run(session, "expect ana 99"));
  assert.throws(() => run(session, "expect phase over"));
  assert.throws(() => run(session, "ana choose invalid"));
  assert.equal(session.state, state);
});

test("views hide secrets from screen and rivals", () => {
  const session = start(3, 1);
  run(session, "ready");
  run(session, "ana choose high");
  assert.match(run(session, "view ana"), /choice=high/);
  for (const viewer of ["screen", "ben"]) {
    assert.doesNotMatch(run(session, `view ${viewer}`), /choice=/);
  }
});

test("bots finish a game and replay reproduces the exact state", () => {
  const session = start(3, 5);
  for (const line of ["bot ben bold", "bot chloe cautious", "bot ana random"]) run(session, line);
  assert.equal(session.state.phase.at, "over");
  const replay = start(3, 5);
  for (const line of session.log) run(replay, line);
  assert.deepEqual(replay.state, session.state);
});

test("sim prints a summary for every player count", () => {
  const output = execFileSync(process.execPath, [fileURLToPath(new URL("sim.ts", import.meta.url)), "5", "--players", "all"], { encoding: "utf8" });
  assert.equal(output.match(/games\/s/g)?.length, 5);
});
