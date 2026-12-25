import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createLink, DEFAULT_CONFIG, type ClientMessage, type LobbyView, type PlayerView, type ServerMessage } from "@game/protocol";
import { createGameServer } from "../apps/server/src/server.ts";
import { ONLINE_HELP, parseOnlineCommand } from "./online.ts";

const LOBBY: LobbyView = {
  at: "lobby", code: "ABCD", localUrl: "", config: DEFAULT_CONFIG,
  players: ["Ana", "Ben", "Ben Gunn"].map((name, id) => ({ id, name, connected: true })),
};

test("online commands parse cleanly and reject invalid inputs", () => {
  assert.equal(parseOnlineCommand("", LOBBY), "redraw");
  assert.equal(parseOnlineCommand("help", LOBBY), "help");
  assert.deepEqual(parseOnlineCommand("roll", LOBBY), { type: "roll" });
  assert.deepEqual(parseOnlineCommand("choose high", LOBBY), { type: "choose", choice: "high" });
  assert.deepEqual(parseOnlineCommand("ready", LOBBY), { type: "ready" });
  assert.deepEqual(parseOnlineCommand("unready", LOBBY), { type: "unready" });
  assert.deepEqual(parseOnlineCommand("Whisper BEN GUNN Go low", LOBBY), { type: "whisper", to: 2, text: "Go low" });
  assert.throws(() => parseOnlineCommand("whisper zoe hi", LOBBY), /Unknown player/);
  assert.throws(() => parseOnlineCommand("whisper ben", LOBBY), /Write your message/);
  assert.throws(() => parseOnlineCommand("dance", LOBBY), /Unknown command/);
  assert.match(ONLINE_HELP, /whisper/);
});

async function openRoom(t: { after(done: () => Promise<void>): void }) {
  const server = await createGameServer({ host: "127.0.0.1", lanHost: "127.0.0.1", devMode: true, timerScale: 0.05, beatScale: 0.01 });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const links: { close(): void }[] = [];
  t.after(async () => {
    for (const link of links) link.close();
    await server.close();
  });

  function connect(first: ClientMessage) {
    const inbox: ServerMessage[] = [];
    let wake = () => {};
    const link = createLink({
      url,
      onOpen: (hasSession) => void (hasSession || link.send(first)),
      onMessage: (message) => {
        inbox.push(message);
        wake();
      },
    });
    links.push(link);
    async function next<Type extends ServerMessage["type"]>(type: Type, matches: (m: Extract<ServerMessage, { type: Type }>) => boolean = () => true) {
      for (;;) {
        while (inbox.length) {
          const message = inbox.shift()! as Extract<ServerMessage, { type: Type }>;
          if (message.type === type && matches(message)) return message;
        }
        const { promise, resolve } = Promise.withResolvers<void>();
        wake = resolve;
        await promise;
      }
    }
    const view = async (at: PlayerView["phase"]["at"]) =>
      (await next("view", ({ view }) => "phase" in view && view.phase.at === at)).view as PlayerView;
    return { link, next, view };
  }

  const screen = connect({ type: "create" });
  const { code } = await screen.next("welcome");
  return { url, code, screen, connect };
}

test("online client plays and restores state on rejoin", { timeout: 20_000 }, async (t) => {
  const { code, screen, connect } = await openRoom(t);
  const phone = connect({ type: "join", code, name: "Ana" });
  const { token } = await phone.next("welcome");
  screen.link.send({ type: "dev_action", action: "setTimerMode", timerMode: "frozen" });
  screen.link.send({ type: "dev_action", action: "fillAndStart", players: 3 });

  phone.link.send(parseOnlineCommand("ready", await phone.view("discuss")) as ClientMessage);
  const choose = await phone.view("choose");
  phone.link.send(parseOnlineCommand("choose high", choose) as ClientMessage);
  const before = await phone.next("view", ({ view }) => "me" in view && view.me.choice === "high");
  phone.link.close();

  const back = connect({ type: "rejoin", code, token });
  assert.equal((await back.next("welcome")).playerId, 0);
  const after = await back.view("choose");
  assert.deepEqual(after, before.view);
});

test("terminal CLI reuses saved token and clears stale tokens", { timeout: 30_000 }, async (t) => {
  const { url, code, screen } = await openRoom(t);
  const temp = mkdtempSync(join(tmpdir(), "game-bp-"));
  const seats = join(temp, "game-boilerplate-tokens.json");
  t.after(() => rmSync(temp, { recursive: true, force: true }));

  const open = (...args: string[]) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("play.ts", import.meta.url)), "--online", code.toLowerCase(), "--name", "Ana", "--url", url, ...args], {
      env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
    });
    t.after(() => void child.kill());
    let output = "";
    const exit = once(child, "exit");
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
    return {
      child, exit,
      type: (line: string) => child.stdin.write(`${line}\n`),
      async prints(text: RegExp) {
        while (!text.test(output)) {
          assert.equal(child.exitCode, null, output);
          await Promise.race([once(child.stdout, "data"), exit]);
        }
        const found = output;
        output = "";
        return found;
      },
    };
  };

  const first = open();
  await first.prints(/Room [A-Z]{4}[^]*Ana/);
  screen.link.send({ type: "dev_action", action: "setTimerMode", timerMode: "frozen" });
  screen.link.send({ type: "dev_action", action: "fillAndStart" });
  await first.prints(/discuss/);
  first.type("ready");
  await first.prints(/choose/);
  first.type("choose mid");
  await first.prints(/choice=mid/);
  first.child.kill();
  await first.exit;

  const second = open();
  await second.prints(/Rejoin later: pnpm play --online [A-Z]{4} --name Ana --url \S+ --token \w+[^]*choice=mid/);
  second.type("quit");
  assert.deepEqual(await second.exit, [0, null]);

  const saved = readFileSync(seats, "utf8");
  const typo = open("--token", "wrong-token");
  await typo.exit;
  assert.equal(readFileSync(seats, "utf8"), saved);

  const [[key]] = Object.entries(JSON.parse(saved)) as [[string, unknown]];
  writeFileSync(seats, JSON.stringify({ [key]: { code, token: "stale-token" } }));
  const stale = open();
  await stale.prints(/✗ Room not found[^]*To join as a new player: pnpm play --online/);
  assert.deepEqual(await stale.exit, [1, null]);
  assert.equal(readFileSync(seats, "utf8"), "{}");
});
