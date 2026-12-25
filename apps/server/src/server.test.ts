import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_CONFIG, MAX_MESSAGE_BYTES, type ClientMessage, type ServerMessage } from "@game/protocol";
import { WebSocket } from "ws";
import { DEV_PRESETS, listScenarios } from "./devPresets.ts";
import { isAt, isGame, openRoom, startServer, TestClient } from "./testing.ts";

const NAMES = ["Zoe", "Yan", "Xia"];
const FAST_GAME = { timerScale: 0.01, beatScale: 0.01 };
const DEV = { devMode: true, beatScale: 0.01 };

type Beat = Extract<ServerMessage, { type: "beat" }>;
const held = (pending: number[]) => ({ roll }: Beat) => roll?.kind === "reveal" && roll.pending.join() === pending.join();

function assertMasked(client: TestClient) {
  for (const message of client.inbox) {
    if (message.type !== "beat" || !message.roll?.pending.length) continue;
    for (const event of message.events) {
      assert.notEqual(event.type, "secretBonus");
      if (event.type !== "reveal") continue;
      for (const entry of event.entries) {
        assert.equal(entry.die === 0, message.roll.pending.includes(entry.player));
        if (message.roll.pending.includes(entry.player)) assert.equal(entry.total, entry.base);
      }
    }
  }
}

test("full game with 1 screen, 2 phones, and 1 bot leaks no secrets or early scores", async (t) => {
  const server = await startServer(t, FAST_GAME);
  const { screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  phones.forEach(({ client }, id) => client.autoplay(id + 1));
  await screen.send({ type: "addBot", kind: "cautious" });
  await screen.send({ type: "start" });
  const { view } = await screen.next("view", isAt("over"));
  assert.ok(isGame(view) && view.players.length === 3);

  const viewers = [["screen", screen], ...phones.map(({ client }, id) => [id, client] as const)] as const;
  for (const [viewer, client] of viewers) {
    if (viewer !== "screen") await client.view("over");
    assertMasked(client);
    let scores = "";
    let beatsSinceView = 0;
    for (const message of client.inbox.filter(({ type }) => type === "view" || type === "beat")) {
      if (message.type === "beat") {
        beatsSinceView++;
        assert.ok(message.events.every((event) => event.type !== "secretBonus" || event.player === viewer));
        continue;
      }
      if (message.type !== "view" || !isGame(message.view)) continue;
      assert.equal(message.view.viewer, viewer);
      assert.doesNotMatch(JSON.stringify(message.view), /"(rng|fixed|token)"/);
      if (message.view.viewer === "screen") assert.ok(!("me" in message.view));
      for (const player of message.view.players) {
        assert.ok(!("choice" in player));
        assert.equal("secretBonus" in player, message.view.phase.at === "over");
      }
      const nextScores = message.view.players.map((p) => p.score).join();
      if (scores && scores !== nextScores) assert.ok(beatsSinceView > 0, "scores never update before reveal beat");
      scores = nextScores;
      beatsSinceView = 0;
    }
  }
});

test("rejoin restores full state in every phase and mid-beat", async (t) => {
  const server = await startServer(t, { devMode: true, beatScale: 0.25 });
  const { code, screen, phones } = await openRoom(server, NAMES);
  await screen.send({ type: "dev_action", action: "setTimerMode", timerMode: "frozen" });

  for (const [preset, at] of [["discuss", "discuss"], ["choose", "choose"], ["game-over", "over"]] as const) {
    const zoe = phones[0]!;
    zoe.client.skip();
    await screen.send({ type: "dev_jump", preset });
    const { view: before } = await zoe.client.view(at);
    await zoe.client.close();
    zoe.client = new TestClient(server);
    await zoe.client.send({ type: "rejoin", code, token: zoe.token });
    assert.equal((await zoe.client.next("welcome")).playerId, 0);
    assert.deepEqual((await zoe.client.view(at)).view, before);
  }

  await screen.send({ type: "dev_jump", preset: "final-round" });
  await Promise.all(phones.map(({ client }) => client.view("choose")));
  for (const { client } of phones) {
    await client.send({ type: "choose", choice: "mid" });
    await client.send({ type: "ready" });
  }
  const zoe = phones[0]!;
  await zoe.client.next("beat", held([0, 1, 2]));
  await zoe.client.send({ type: "ready" });
  assert.equal((await zoe.client.next("error")).code, "waitForReveal");

  for (const { client } of phones) await client.send({ type: "roll" });
  const rolled = await zoe.client.next("beat", held([]));
  await sleep(60);
  const back = new TestClient(server);
  await back.send({ type: "rejoin", code, token: zoe.token });
  const viewMsg = await back.next("view");
  assert.ok(isGame(viewMsg.view) && viewMsg.view.phase.at === "choose");
  const rest = await back.next("beat");
  assert.equal(rest.events[0]?.type, "reveal");
  assert.ok(rest.durationMs < rolled.durationMs);
  await back.close();
});

test("invalid messages, lobby checks, leave, reseating, and reclaim", async (t) => {
  const server = await startServer(t);
  const { code, screen, phones } = await openRoom(server, ["Zoe"]);
  const zoe = phones[0]!.client;
  const bad: [string, RegExp][] = [
    ["{", /not valid JSON/],
    [JSON.stringify({ type: "whisper", to: 1, text: "x".repeat(MAX_MESSAGE_BYTES) }), /too large/],
    [`{"type":"fire"}`, /Unknown message type/],
    [`{"type":"choose","choice":"bogus"}`, /unknown choice/],
    [`{"type":"ready"}`, /not started/],
    [`{"type":"start"}`, /Only the main screen/],
  ];
  for (const [raw, reason] of bad) {
    await zoe.raw(raw);
    assert.match((await zoe.next("error")).reason, reason);
  }
  await screen.send({ type: "start" });
  assert.match((await screen.next("error")).reason, /2 to 6 players/);

  await screen.send({ type: "addBot", kind: "bold" });
  await screen.next("view", ({ view }) => view.players.length === 2);
  const yan = new TestClient(server);
  await yan.send({ type: "join", code, name: "zoe" });
  assert.equal((await yan.next("error")).code, "nameTaken");
  await yan.send({ type: "join", code: code.toLowerCase(), name: "Yan" });
  assert.equal((await yan.next("welcome")).playerId, 2);
  await screen.send({ type: "removeBot", playerId: 0 });
  assert.equal((await screen.next("error")).code, "notABot");
  await screen.send({ type: "removeBot", playerId: 1 });
  assert.equal((await yan.next("welcome")).playerId, 1);

  // Lobby leave frees the seat and shifts later players.
  await zoe.send({ type: "leave" });
  assert.equal((await yan.next("welcome")).playerId, 0);
  await zoe.send({ type: "ready" });
  assert.equal((await zoe.next("error")).code, "joinFirst");

  // Reclaim disconnected seat by name rotates token.
  await yan.close();
  await sleep(20);
  const returned = new TestClient(server);
  await returned.send({ type: "join", code, name: "yan" });
  const welcome = await returned.next("welcome");
  assert.equal(welcome.playerId, 0);

  await screen.send({ type: "addBot" });
  await screen.send({ type: "start" });
  await returned.view("discuss");
  await returned.send({ type: "leave" });
  assert.equal((await returned.next("error")).code, "gameAlreadyStarted");
  const late = new TestClient(server);
  await late.send({ type: "join", code, name: "Late" });
  assert.equal((await late.next("error")).code, "gameAlreadyStarted");
  await late.close();
  await returned.close();
});

test("secret choices send no view to other players or screen", async (t) => {
  const server = await startServer(t, DEV);
  const { screen, phones } = await openRoom(server, NAMES);
  const [zoe, yan] = phones.map(({ client }) => client) as [TestClient, TestClient];
  await screen.send({ type: "dev_jump", preset: "choose" });
  await Promise.all([zoe.view("choose"), yan.view("choose"), screen.view("choose")]);
  const before = [screen.inbox.length, yan.inbox.length];
  await zoe.send({ type: "choose", choice: "high" });
  assert.equal((await zoe.view("choose")).view.me.choice, "high");
  await sleep(50);
  assert.deepEqual([screen.inbox.length, yan.inbox.length], before);
});

test("timed games pause cleanly on screen disconnect and pause button", async (t) => {
  const server = await startServer(t, { ...DEV, timerScale: 0.02 });
  const { code, screen, token, phones } = await openRoom(server, ["Zoe", "Yan"]);
  await screen.send({ type: "configure", config: { rounds: 1, turnSeconds: 30 } });
  await screen.send({ type: "start" });
  const first = await screen.view("discuss");
  assert.ok(first.timeLeftMs! > 400 && first.timeLeftMs! <= 620);
  await sleep(100);
  await screen.close();

  await sleep(600);
  const back = new TestClient(server);
  await back.send({ type: "rejoin", code, token });
  assert.equal((await back.next("welcome")).role, "screen");
  const resumed = await back.view("discuss");
  assert.equal(resumed.paused, false);
  assert.ok(resumed.timeLeftMs! > 250 && resumed.timeLeftMs! < 550);

  await back.send({ type: "pause", paused: true });
  assert.equal((await back.view("discuss")).paused, true);
  await sleep(600);
  await back.send({ type: "pause", paused: false });
  await phones[0]!.client.view("choose");
  await back.close();
});

test("private whispers reach only the target during discuss", async (t) => {
  const server = await startServer(t, DEV);
  const { screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  const [zoe, yan] = phones.map(({ client }) => client) as [TestClient, TestClient];
  await screen.send({ type: "dev_jump", preset: "discuss" });
  await Promise.all([zoe.view("discuss"), yan.view("discuss")]);

  await zoe.send({ type: "whisper", to: 1, text: "Go low" });
  assert.deepEqual(
    { ...(await yan.next("whisper")), receivedAt: undefined },
    { type: "whisper", from: 0, fromName: "Zoe", text: "Go low", receivedAt: undefined },
  );
  await zoe.send({ type: "whisper", to: 0, text: "Self" });
  assert.equal((await zoe.next("error")).code, "chooseOtherPlayer");
  assert.equal(screen.inbox.filter((m) => m.type === "whisper").length, 0);

  await screen.send({ type: "dev_jump", preset: "choose" });
  await zoe.view("choose");
  await zoe.send({ type: "whisper", to: 1, text: "Late" });
  assert.equal((await zoe.next("error")).code, "whisperOnlyInDiscuss");
});

test("held reveal waits for throws, respects pause, auto-rolls on disconnect, and expireNow throws pending dice", async (t) => {
  const server = await startServer(t, DEV);
  const { screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  const [zoe, yan] = phones.map(({ client }) => client) as [TestClient, TestClient];
  await screen.send({ type: "dev_jump", preset: "choose" });
  await Promise.all([zoe.view("choose"), yan.view("choose")]);
  await zoe.send({ type: "choose", choice: "high" });
  await zoe.send({ type: "ready" });
  await yan.send({ type: "choose", choice: "low" });
  await yan.send({ type: "ready" });
  await screen.next("beat", held([0, 1]));

  await screen.send({ type: "pause", paused: true });
  await zoe.next("view", ({ paused }) => paused);
  await zoe.send({ type: "roll" });
  await sleep(40);
  assert.ok(screen.inbox.every((m) => m.type !== "beat" || m.roll?.pending.length === 2));
  await screen.send({ type: "pause", paused: false });
  await zoe.next("view", ({ paused }) => !paused);

  await zoe.send({ type: "roll" });
  const partial = await screen.next("beat", held([1]));
  assert.deepEqual(partial.roll!.rolled, [2, 0]);
  await yan.close();
  await screen.next("beat", held([]));
  for (const client of [screen, zoe, yan]) assertMasked(client);

  await screen.send({ type: "dev_jump", preset: "final-round" });
  await zoe.view("choose");
  await screen.send({ type: "dev_action", action: "expireNow" });
  await screen.next("beat", held([0]));
  await screen.send({ type: "dev_action", action: "expireNow" });
  await screen.next("beat", held([]));
});

test("inactive takeover plays defaults while another phone is connected and waits when none are left", async (t) => {
  const server = await startServer(t, { ...FAST_GAME, inactiveAfterMs: 30 });
  const { code, screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  await screen.send({ type: "start" });
  await screen.view("discuss");
  for (const { client } of phones) await client.close();
  await screen.next("view", ({ inactive }) => inactive?.length === 2);
  await sleep(120);
  assert.ok(!screen.inbox.some(({ type }) => type === "beat"));

  const back = new TestClient(server);
  back.autoplay(1);
  await back.send({ type: "rejoin", code, token: phones[0]!.token });
  await screen.view("over");
  await back.close();
});

test("dev presets, dev actions, configure, restart, and ping timeout", async (t) => {
  const server = await startServer(t, { ...DEV, pingIntervalMs: 50 });
  const { screen, phones: [phone] } = await openRoom(server, ["Zoe"]);
  const zoe = phone!.client;
  const { devPresets, scenarios } = await zoe.next("view");
  assert.deepEqual([devPresets, scenarios], [DEV_PRESETS, listScenarios()]);

  await screen.send({ type: "configure", config: { rounds: 1 } } as ClientMessage);
  await zoe.next("view", ({ view }) => !isGame(view) && view.config.rounds === 1);
  await zoe.send({ type: "configure", config: { rounds: 2 } } as ClientMessage);
  assert.equal((await zoe.next("error")).code, "screenOnly");

  await zoe.send({ type: "dev_action", action: "fillAndStart", players: 3, botKind: "bold" });
  await zoe.view("discuss");
  await zoe.send({ type: "dev_action", action: "botWhisper" });
  assert.equal((await zoe.next("whisper")).from, 1);

  await zoe.send({ type: "dev_jump", preset: "game-over" });
  await zoe.view("over");
  await zoe.send({ type: "restart" });
  assert.equal((await zoe.view("discuss")).view.round, 1);

  await zoe.send({ type: "dev_jump", preset: "game-over" });
  await zoe.view("over");
  await zoe.send({ type: "restart", toLobby: true });
  await screen.next("view", ({ view }) => !isGame(view));

  // Unresponsive screen gets reaped by pingIntervalMs and pauses the game.
  const raw = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, { autoPong: false });
  t.after(() => raw.terminate());
  await once(raw, "open");
  const code = await new Promise<string>((resolve) => {
    raw.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === "welcome") resolve(msg.code);
    });
    raw.send(JSON.stringify({ type: "create" }));
  });
  const watcher = new TestClient(server);
  await watcher.send({ type: "join", code, name: "Ana" });
  await watcher.next("welcome");
  await watcher.send({ type: "dev_action", action: "fillAndStart" });
  await watcher.view("discuss");
  await once(raw, "close", { signal: AbortSignal.timeout(2000) });
  assert.equal((await watcher.next("view", (msg) => msg.paused)).paused, true);
  await watcher.close();
});
