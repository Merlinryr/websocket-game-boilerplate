import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { MAX_MESSAGE_BYTES } from "@game/protocol";
import { WebSocket } from "ws";
import { basePathOf, buildBaseUrl, buildJoinUrl, detectLanHost, normalizeBasePath } from "./network.ts";
import { isGame, openRoom, startServer, TestClient } from "./testing.ts";

test("an oversized message gets an error, and a huge one closes only its own socket", async (t) => {
  const server = await startServer(t);
  const { screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  const [zoe, yan] = phones.map(({ client }) => client) as [TestClient, TestClient];
  await zoe.raw("x".repeat(MAX_MESSAGE_BYTES + 1));
  assert.equal((await zoe.next("error")).reason, "Message is too large");
  await yan.raw("x".repeat(MAX_MESSAGE_BYTES * 8 + 1));
  const { view } = await screen.next("view", ({ view }) => !isGame(view) && view.players[1]?.connected === false);
  assert.equal(!isGame(view) && view.players[0]!.connected, true);
});

test("repeated wrong codes get slower answers per address until a valid join", async (t) => {
  const server = await startServer(t, { wrongCodeBaseDelayMs: 40, trustProxy: true });
  const { code } = await openRoom(server, []);
  const wrong = code === "AAAA" ? "BBBB" : "AAAA";
  const guess = async (client: TestClient) => {
    const start = performance.now();
    await client.send({ type: "join", code: wrong, name: "Eve" });
    assert.equal((await client.next("error")).reason, "Room not found");
    return performance.now() - start;
  };
  const eve = new TestClient(server, { "x-forwarded-for": "203.0.113.5, 10.0.0.1" });
  const zoe = new TestClient(server, { "x-forwarded-for": "203.0.113.6" });
  for (const least of [40, 80, 160]) assert.ok((await guess(eve)) >= least - 5);
  assert.ok((await guess(zoe)) < 120);

  const parallel = [1, 2].map(() => new TestClient(server, { "x-forwarded-for": "203.0.113.5" }));
  const start = performance.now();
  await Promise.all(parallel.map(guess));
  assert.ok(performance.now() - start >= 320 + 640 - 10, "parallel guesses wait for each other");

  await eve.send({ type: "rejoin", code, token: "not-a-token" });
  assert.equal((await eve.next("error")).reason, "Room not found");
  await eve.send({ type: "join", code, name: "Eve" });
  await eve.next("welcome");
  assert.ok((await guess(eve)) < 120);
});

test("a room is deleted when nobody is connected past emptyRoomTtlMs", async (t) => {
  const server = await startServer(t, { emptyRoomTtlMs: 200 });
  const { code, screen, phones } = await openRoom(server, ["Zoe"]);
  assert.match(code, /^[A-HJ-NP-Z]{4}$/);
  await screen.close();
  await sleep(350);
  assert.ok(server.hasRoom(code), "a connected phone keeps the room alive");
  await phones[0]!.client.close();
  const back = new TestClient(server);
  await sleep(100);
  await back.send({ type: "rejoin", code, token: phones[0]!.token });
  await back.next("view");
  await sleep(300);
  assert.equal(server.roomCount(), 1);
  await back.close();
  await sleep(400);
  assert.equal(server.roomCount(), 0);
  assert.equal(server.hasRoom(code), false);
});

test("one socket cannot exceed the 1000-room cap", async (t) => {
  const server = await startServer(t);
  const client = new TestClient(server);
  for (let i = 0; i <= 1000; i++) await client.send({ type: "create" });
  assert.match((await client.next("error")).reason, /server is full/);
  assert.equal(server.roomCount(), 1000);
});

test("join URL uses publicUrl or LAN host", async (t) => {
  const server = await startServer(t, { publicUrl: "https://game.example/" });
  const { code, screen } = await openRoom(server, []);
  const { view } = await screen.next("view");
  assert.equal(!isGame(view) && view.localUrl, `https://game.example/phone/?code=${code}`);
  assert.equal(server.baseUrl, "https://game.example");
  assert.equal(buildJoinUrl(buildBaseUrl(3000, { lanHost: "192.168.1.4", tls: {} }), "ABCD"), "https://192.168.1.4:3000/phone/?code=ABCD");
  assert.match(detectLanHost(), /^\d+\.\d+\.\d+\.\d+$/);
});

test("production refuses dev messages inside and outside a room", async (t) => {
  const server = await startServer(t);
  const { screen } = await openRoom(server, ["Zoe"]);
  const { devSeed, devPresets, scenarios } = await screen.next("view");
  assert.deepEqual([devSeed, devPresets, scenarios], [undefined, undefined, undefined]);
  for (const client of [screen, new TestClient(server)]) {
    await client.send({ type: "dev_jump", preset: "choose" });
    assert.equal((await client.next("error")).reason, "Dev mode is disabled");
    await client.send({ type: "dev_action", action: "fillAndStart" });
    assert.equal((await client.next("error")).reason, "Dev mode is disabled");
  }
});

test("static serving protects paths and blocks /table in production", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "game-bp-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const app of ["phone", "screen"]) {
    mkdirSync(join(root, app, "assets"), { recursive: true });
    writeFileSync(join(root, app, "index.html"), `${app} page`);
    writeFileSync(join(root, app, "assets/app.js"), `${app} script`);
  }
  writeFileSync(join(root, "screen/table.html"), "table");
  writeFileSync(join(root, "secret.txt"), "secret");
  const server = await startServer(t, { staticPhoneDir: join(root, "phone"), staticScreenDir: join(root, "screen") });
  const get = async (path: string, method = "GET") => {
    const req = request({ port: server.port, path, method }).end();
    const [res] = await once(req, "response");
    return { status: res.statusCode, type: res.headers["content-type"], location: res.headers.location, body: (await res.toArray()).join("") };
  };

  assert.deepEqual(JSON.parse((await get("/health")).body), { ok: true, rooms: 0 });
  for (const path of ["/table", "/table/", "/table/x", "/table.html", "/table?x=1", "/%74able", "/x/..%2ftable.html"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  const redirect = await get("/phone?code=ABCD");
  assert.deepEqual([redirect.status, redirect.location], [302, "/phone/?code=ABCD"]);
  assert.equal((await get("/")).body, "screen page");
  assert.equal((await get("/some/page")).body, "screen page");
  assert.equal((await get("/phone/?code=ABCD")).body, "phone page");
  const script = await get("/phone/assets/app.js");
  assert.deepEqual([script.body, script.type], ["phone script", "text/javascript; charset=utf-8"]);
  assert.equal((await get("/assets/missing.js")).status, 404);
  for (const path of ["/../secret.txt", "/..%2fsecret.txt", "/phone/..%2f..%2fsecret.txt", "/..%5csecret.txt"]) {
    const { status, body } = await get(path);
    assert.ok(status === 404 && body !== "secret", path);
  }
  assert.equal((await get("/%")).status, 400);
  assert.equal((await get("//")).status, 400);
  assert.equal((await get("/", "POST")).status, 405);

  const other = new WebSocket(`ws://127.0.0.1:${server.port}/other`);
  await once(other, "error");
  assert.equal((await get("/health")).status, 200);
});

test("network helpers and server support subroutes and cf-connecting-ip", async (t) => {
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("/"), "");
  assert.equal(normalizeBasePath("play/"), "/play");
  assert.equal(normalizeBasePath("//games//signal///"), "/games/signal");
  assert.equal(basePathOf({ publicUrl: "https://merlinroyer.com/play/" }), "/play");
  assert.equal(basePathOf({ basePath: "/custom/", publicUrl: "https://merlinroyer.com/play" }), "/custom");
  assert.equal(buildBaseUrl(3000, { lanHost: "192.168.1.4", basePath: "/play/" }), "http://192.168.1.4:3000/play");

  const root = mkdtempSync(join(tmpdir(), "game-bp-sub-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const app of ["phone", "screen"]) {
    mkdirSync(join(root, app, "assets"), { recursive: true });
    writeFileSync(join(root, app, "index.html"), `${app} subpage`);
    writeFileSync(join(root, app, "assets/app.js"), `${app} subscript`);
  }
  writeFileSync(join(root, "secret.txt"), "secret");
  const server = await startServer(t, {
    basePath: "/play",
    trustProxy: true,
    wrongCodeBaseDelayMs: 40,
    staticPhoneDir: join(root, "phone"),
    staticScreenDir: join(root, "screen"),
  });
  const get = async (path: string) => {
    const req = request({ port: server.port, path }).end();
    const [res] = await once(req, "response");
    return { status: res.statusCode, location: res.headers.location, body: (await res.toArray()).join("") };
  };

  assert.equal(server.basePath, "/play");
  assert.equal((await get("/")).status, 302);
  assert.equal((await get("/")).location, "/play/");
  assert.equal((await get("/play")).location, "/play/");
  assert.equal((await get("/play/phone?code=ABCD")).location, "/play/phone/?code=ABCD");
  assert.equal((await get("/health")).status, 200);
  assert.equal((await get("/play/health")).status, 200);
  assert.equal((await get("/play/")).body, "screen subpage");
  assert.equal((await get("/play/phone/?code=ABCD")).body, "phone subpage");
  assert.equal((await get("/play/phone/assets/app.js")).body, "phone subscript");
  assert.equal((await get("/play/table")).status, 404);
  assert.equal((await get("/other")).status, 404);
  assert.equal((await get("/play/..%2fsecret.txt")).status, 404);

  const rootWs = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  await once(rootWs, "error");

  const cfWs = new WebSocket(`ws://127.0.0.1:${server.port}/play/ws`, { headers: { "cf-connecting-ip": "198.51.100.9" } });
  const cfOther = new WebSocket(`ws://127.0.0.1:${server.port}/play/ws`, { headers: { "cf-connecting-ip": "198.51.100.10" } });
  await Promise.all([once(cfWs, "open"), once(cfOther, "open")]);
  t.after(() => { cfWs.close(); cfOther.close(); });

  const guess = async (ws: WebSocket) => {
    const start = performance.now();
    ws.send(JSON.stringify({ type: "join", code: "AAAA", name: "Eve" }));
    const [msg] = await once(ws, "message");
    assert.equal(JSON.parse(String(msg)).reason, "Room not found");
    return performance.now() - start;
  };
  assert.ok((await guess(cfWs)) >= 35);
  assert.ok((await guess(cfWs)) >= 75);
  assert.ok((await guess(cfOther)) < 120);
});
