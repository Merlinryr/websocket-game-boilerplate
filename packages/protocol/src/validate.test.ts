import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BEATS, DEFAULT_CONFIG, MAX_MESSAGE_BYTES, MAX_NAME_LEN, MAX_WHISPER_LEN, TIMERS,
  createLink, parseClientMessage, parseServerMessage, resolveWsUrl, scaleBeats, scaleMs, scaleTimers,
  type ClientMessage, type LinkOptions, type LinkStatus, type ServerMessage,
} from "./index.ts";

const client = (message: unknown) => parseClientMessage(JSON.stringify(message));
const server = (message: unknown) => parseServerMessage(JSON.stringify(message));

function refused(message: unknown, reason: RegExp, parse: (message: unknown) => ReturnType<typeof client | typeof server> = client) {
  const result = parse(message);
  assert.ok(!result.ok, `Accepted ${JSON.stringify(message)}`);
  assert.match(result.reason, reason);
}

const TOKEN = "secret-token";

const VALID: { [Type in ClientMessage["type"]]: Extract<ClientMessage, { type: Type }>[] } = {
  create: [{ type: "create" }, { type: "create", seed: -7 }],
  start: [{ type: "start" }],
  configure: [{ type: "configure", config: {} }, { type: "configure", config: { rounds: 10, turnSeconds: 30 } }],
  restart: [{ type: "restart" }, { type: "restart", toLobby: true }],
  leave: [{ type: "leave" }],
  roll: [{ type: "roll" }],
  pause: [{ type: "pause", paused: false }],
  addBot: [{ type: "addBot" }, { type: "addBot", kind: "cautious" }],
  removeBot: [{ type: "removeBot", playerId: 0 }],
  join: [{ type: "join", code: "ABCD", name: "Ana" }],
  rejoin: [{ type: "rejoin", code: "ABCD", token: TOKEN }],
  whisper: [{ type: "whisper", to: 10, text: "Go low?" }],
  choose: [{ type: "choose", choice: "low" }, { type: "choose", choice: "mid" }, { type: "choose", choice: "high" }],
  ready: [{ type: "ready" }],
  unready: [{ type: "unready" }],
  dev_jump: [{ type: "dev_jump", preset: "scenario:example-round" }],
  dev_action: [
    { type: "dev_action", action: "fillAndStart", players: 4, botKind: "random" },
    { type: "dev_action", action: "setTimerMode", timerMode: "frozen" },
    { type: "dev_action", action: "botWhisper" },
  ],
};

test("every client message passes unchanged", () => {
  for (const message of Object.values(VALID).flat()) assert.deepEqual(client(message), { ok: true, message });
});

test("codes, names and whispers are cleaned, unknown fields are removed", () => {
  assert.deepEqual(client({ type: "join", code: " abcd ", name: "  Ana  ", admin: true }), {
    ok: true, message: { type: "join", code: "ABCD", name: "Ana" },
  });
  assert.deepEqual(client({ type: "whisper", to: 1, text: " deal? ", extra: 1 }), {
    ok: true, message: { type: "whisper", to: 1, text: "deal?" },
  });
});

test("size is counted in UTF-8 bytes", () => {
  const padded = (length: number) => '{"type":"ready"}'.padEnd(length);
  assert.ok(parseClientMessage(padded(MAX_MESSAGE_BYTES)).ok);
  assert.deepEqual(parseClientMessage(padded(MAX_MESSAGE_BYTES + 1)), { ok: false, code: "messageTooLarge", reason: "Message is too large" });
  refused({ type: "ready", pad: "é".repeat(MAX_MESSAGE_BYTES / 2) }, /too large/);
});

test("broken JSON, non-objects and unknown types are refused", () => {
  for (const raw of ["", "{", "undefined"]) assert.deepEqual(parseClientMessage(raw), { ok: false, code: "invalidJson", reason: "Message is not valid JSON" });
  for (const value of [null, [], [{ type: "ready" }], 1, "ready", true]) refused(value, /must be an object/);
  for (const type of [undefined, null, 1, ["ready"], "nope", "view", "toString", "__proto__"]) refused({ type }, /Unknown message type/);
});

test("bad text, numbers, choices, and config are refused", () => {
  for (const code of [undefined, 1234, "", "ABC", "ABCDE", "AB1D", "AB D"]) refused({ type: "join", code, name: "Ana" }, /^code/);
  for (const name of [undefined, 5, "", "   ", "x".repeat(MAX_NAME_LEN + 1), "a\nb", "a\u0000b"]) refused({ type: "join", code: "ABCD", name }, /^name/);
  for (const text of [undefined, "", " ", "x".repeat(MAX_WHISPER_LEN + 1), "a\tb"]) refused({ type: "whisper", to: 1, text }, /^text/);
  for (const token of [undefined, "", "short", "x".repeat(129)]) refused({ type: "rejoin", code: "ABCD", token }, /^token/);
  for (const preset of [undefined, "", "../etc", "a b", "x".repeat(65)]) refused({ type: "dev_jump", preset }, /^preset/);
  for (const bad of ["extreme", "", null, 1]) refused({ type: "choose", choice: bad }, /unknown choice/);
  for (const id of [undefined, null, "1", -1, 1.5, 11]) {
    refused({ type: "removeBot", playerId: id }, /^playerId/);
    refused({ type: "whisper", to: id, text: "hi" }, /^to/);
  }
  refused({ type: "configure", config: { rounds: 11 } }, /^rounds/);
  refused({ type: "configure", config: { turnSeconds: 121 } }, /^turnSeconds/);
  refused({ type: "pause", paused: 1 }, /^paused/);
  refused({ type: "addBot", kind: "genius" }, /^kind/);
  refused({ type: "dev_action", action: "setTimerMode", timerMode: "slow" }, /^timerMode/);
});

const WELCOME: ServerMessage = { type: "welcome", code: "ABCD", token: TOKEN, role: "phone", playerId: 1 };
const LOBBY: ServerMessage = {
  type: "view", paused: false, view: { at: "lobby", code: "ABCD", players: [], localUrl: "http://10.0.0.2", config: DEFAULT_CONFIG },
};
const SHARED = { round: 1, phase: { at: "discuss" as const }, players: [], config: DEFAULT_CONFIG };

test("server messages: valid and invalid", () => {
  const me = { id: 0, name: "Ana", score: 0, secretBonus: 0, ready: false };
  const valid: ServerMessage[] = [
    WELCOME,
    { type: "welcome", code: "ABCD", token: TOKEN, role: "screen" },
    LOBBY,
    { type: "view", paused: true, view: { ...SHARED, viewer: "screen" }, timeLeftMs: 1200, timerMode: "fast", devPresets: [{ id: "a", label: "A" }], scenarios: ["example-round"] },
    { type: "view", paused: false, view: { ...SHARED, viewer: 0, me } },
    { type: "beat", events: [{ type: "round", round: 1 }], durationMs: 1000, roll: { kind: "reveal", pending: [0], rolled: [1] } },
    { type: "whisper", from: 1, fromName: "Ben", text: "hi" },
    { type: "error", reason: "No", code: "unknownMessageType" },
  ];
  for (const message of valid) assert.deepEqual(server(message), { ok: true, message });

  const bad: [unknown, RegExp][] = [
    [null, /object/],
    [{ type: "ready" }, /Unknown message type/],
    [{ ...WELCOME, token: "" }, /^token/],
    [{ ...LOBBY, view: { at: "lobby" } }, /^players/],
    [{ ...LOBBY, view: { ...SHARED, viewer: 1 } }, /^me/],
    [{ type: "beat", events: [{}], durationMs: 1 }, /^events/],
    [{ type: "whisper", from: 1, text: "x" }, /^fromName/],
    [{ type: "error", reason: "No" }, /^code/],
  ];
  for (const [message, reason] of bad) refused(message, reason, server);
});

test("timers and beats scale", () => {
  assert.deepEqual(scaleTimers(1), TIMERS);
  assert.deepEqual(scaleBeats(1), BEATS);
  assert.equal(scaleMs(0, 5), 0);
  assert.equal(scaleMs(1000, 1e-9), 10);
  assert.equal(scaleBeats(0.1).reveal, 420);
  assert.equal(scaleBeats(5).over, 0);
});

class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  sent: ClientMessage[] = [];
  constructor() {
    super();
    FakeSocket.all.push(this);
  }
  static get last() { return FakeSocket.all.at(-1)!; }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  close() { this.dispatchEvent(new Event("close")); }
  open() { this.dispatchEvent(new Event("open")); }
  receive(data: string) { this.dispatchEvent(new MessageEvent("message", { data })); }
}

function link(options: Partial<LinkOptions> = {}) {
  FakeSocket.all = [];
  const messages: ServerMessage[] = [];
  const statuses: LinkStatus[] = [];
  const opens: boolean[] = [];
  const it = createLink({
    url: "ws://test",
    onMessage: (message) => messages.push(message),
    onStatus: (status) => statuses.push(status),
    onOpen: (hasSession) => opens.push(hasSession),
    reconnectBaseMs: 1000,
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    ...options,
  });
  return { it, messages, statuses, opens };
}

const REJOIN: ClientMessage = { type: "rejoin", code: "ABCD", token: TOKEN };
const JOIN: ClientMessage = { type: "join", code: "ABCD", name: "Ana" };

test("link: queues, keeps the welcome, rejoins first after a drop", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, messages, statuses, opens } = link();
  assert.equal(it.status(), "connecting");
  it.send(JOIN);
  FakeSocket.last.open();
  assert.deepEqual(FakeSocket.last.sent, [JOIN]);
  assert.equal(it.getSession(), null);

  FakeSocket.last.receive(JSON.stringify(WELCOME));
  assert.deepEqual(messages, [WELCOME]);
  assert.deepEqual(it.getSession(), { code: "ABCD", token: TOKEN, role: "phone", playerId: 1 });

  FakeSocket.last.close();
  it.send({ type: "ready" });
  it.send(REJOIN);
  t.mock.timers.tick(999);
  assert.equal(FakeSocket.all.length, 1);
  t.mock.timers.tick(1);
  assert.equal(FakeSocket.all.length, 2);
  FakeSocket.last.open();
  assert.deepEqual(FakeSocket.last.sent, [REJOIN, { type: "ready" }]);
  assert.deepEqual(statuses, ["open", "reconnecting", "open"]);
  assert.deepEqual(opens, [false, true]);
});

test("link: backoff caps at 5s and resets on open", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  link();
  const waits = (ms: number) => {
    const { length } = FakeSocket.all;
    FakeSocket.last.close();
    t.mock.timers.tick(ms - 1);
    assert.equal(FakeSocket.all.length, length);
    t.mock.timers.tick(1);
    assert.equal(FakeSocket.all.length, length + 1);
  };
  for (const ms of [1000, 2000, 4000, 5000, 5000]) waits(ms);
  FakeSocket.last.open();
  waits(1000);
});

test("link: close stops reconnecting and broken frames are dropped", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const warn = t.mock.method(console, "warn", () => {});
  const { it, messages, statuses } = link();
  FakeSocket.last.open();
  FakeSocket.last.receive("nope");
  FakeSocket.last.receive(JSON.stringify({ type: "beat" }));
  assert.equal(warn.mock.callCount(), 2);
  FakeSocket.last.close();
  it.close();
  t.mock.timers.tick(60_000);
  FakeSocket.last.receive(JSON.stringify(WELCOME));
  assert.equal(FakeSocket.all.length, 1);
  assert.equal(it.status(), "closed");
  assert.deepEqual(statuses, ["open", "reconnecting", "closed"]);
  assert.deepEqual(messages, []);
});

function withStorage(t: { after: (fn: () => void) => void }, name: "localStorage" | "sessionStorage", descriptor: PropertyDescriptor) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, ...descriptor });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function fakeStorage() {
  const items = new Map<string, string>();
  return {
    items,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  };
}

test("link: session persists in localStorage or sessionStorage and survives throwing storage", (t) => {
  const local = fakeStorage();
  const session = fakeStorage();
  withStorage(t, "localStorage", { value: local.value });
  withStorage(t, "sessionStorage", { value: session.value });

  link({ storageKey: "phone-main" });
  FakeSocket.last.open();
  FakeSocket.last.receive(JSON.stringify(WELCOME));
  assert.equal(local.items.size, 1);
  assert.equal(session.items.size, 0);

  const { it } = link({ storageKey: "phone-main" });
  FakeSocket.last.open();
  assert.deepEqual(FakeSocket.last.sent, [REJOIN]);
  it.clearSession();
  assert.equal(local.items.size, 0);

  link({ storageKey: "slot-1", storage: "session" });
  FakeSocket.last.open();
  FakeSocket.last.receive(JSON.stringify(WELCOME));
  assert.equal(session.items.size, 1);

  withStorage(t, "localStorage", { get() { throw new Error("denied"); } });
  const denied = link({ storageKey: "seat-1" }).it;
  FakeSocket.last.open();
  FakeSocket.last.receive(JSON.stringify(WELCOME));
  assert.equal(denied.getSession()?.token, TOKEN);
});

test("link: wake reconnects, probes silent sockets, and removes listeners on close", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const doc = new EventTarget() as EventTarget & { visibilityState: string };
  doc.visibilityState = "visible";
  const win = new EventTarget();
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
    else Reflect.deleteProperty(globalThis, "document");
    if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const { it } = link({ probeMs: 500 });
  FakeSocket.last.open();
  FakeSocket.last.receive(JSON.stringify(WELCOME));

  FakeSocket.last.close();
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(FakeSocket.all.length, 2);
  FakeSocket.last.open();

  const healthy = FakeSocket.last;
  win.dispatchEvent(new Event("online"));
  healthy.receive(JSON.stringify(WELCOME));
  t.mock.timers.tick(500);
  assert.equal(FakeSocket.all.length, 2);

  win.dispatchEvent(new Event("pageshow"));
  t.mock.timers.tick(500);
  assert.equal(FakeSocket.all.length, 3);

  it.close();
  doc.dispatchEvent(new Event("visibilitychange"));
  win.dispatchEvent(new Event("online"));
  win.dispatchEvent(new Event("pageshow"));
  assert.equal(FakeSocket.all.length, 3);
});

test("resolveWsUrl supports root and nested subroutes", () => {
  assert.equal(resolveWsUrl("ws", "http://localhost:3000/"), "ws://localhost:3000/ws");
  assert.equal(resolveWsUrl("ws", "http://localhost:3000/table"), "ws://localhost:3000/ws");
  assert.equal(resolveWsUrl("../ws", "http://localhost:3000/phone/?code=ABCD"), "ws://localhost:3000/ws");
  assert.equal(resolveWsUrl("ws", "https://merlinroyer.com/play/"), "wss://merlinroyer.com/play/ws");
  assert.equal(resolveWsUrl("../ws", "https://merlinroyer.com/play/phone/?code=ABCD&lang=fr"), "wss://merlinroyer.com/play/ws");
  assert.equal(resolveWsUrl("../ws", "https://merlinroyer.com/games/signal/phone/?code=ABCD"), "wss://merlinroyer.com/games/signal/ws");
});
