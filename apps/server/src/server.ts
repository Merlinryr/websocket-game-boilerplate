import { randomInt } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { extname, posix, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { MAX_MESSAGE_BYTES, parseClientMessage, ROOM_NOT_FOUND, type ClientMessage, type CodedError } from "@game/protocol";
import { WebSocketServer, type WebSocket } from "ws";
import { DEV_PRESETS, listScenarios } from "./devPresets.ts";
import { basePathOf, buildBaseUrl, type BaseUrlOptions } from "./network.ts";
import { Room, type Client } from "./room.ts";

export type GameServerOptions = Omit<BaseUrlOptions, "tls"> & {
  /** 0 picks a free port. */
  port?: number;
  host?: string;
  tls?: { cert: string | Buffer; key: string | Buffer };
  devMode?: boolean;
  timerScale?: number;
  beatScale?: number;
  emptyRoomTtlMs?: number;
  inactiveAfterMs?: number;
  wrongCodeBaseDelayMs?: number;
  pingIntervalMs?: number;
  /** Enable only behind a proxy that overwrites `x-forwarded-for`. */
  trustProxy?: boolean;
  staticPhoneDir?: string;
  staticScreenDir?: string;
  /** Serves pages in place of static files (used by Vite in dev mode). */
  middleware?: RequestListener;
};
export type GameServer = Awaited<ReturnType<typeof createGameServer>>;

type Attempts = { wrong: number; at: number; queue: Promise<void> };

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const MAX_WRONG_CODE_DELAY_MS = 5000;
const MAX_ROOMS = 1000;
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const dist = (app: string) => fileURLToPath(new URL(`../../${app}/dist`, import.meta.url));

function urlOf(req: IncomingMessage): { path: string; search: string } | undefined {
  try {
    const { pathname, search } = new URL(req.url ?? "/", "http://localhost");
    return { path: posix.normalize(decodeURIComponent(pathname)), search };
  } catch {}
}

function reply(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type }).end(body);
}

async function sendFile(res: ServerResponse, dir: string, path: string) {
  const root = resolve(dir);
  const file = resolve(root, `.${path}`);
  const candidates = [...(file.startsWith(root + sep) ? [file] : []), ...(extname(path) ? [] : [resolve(root, "index.html")])];
  for (const candidate of candidates) {
    const body = await readFile(candidate).catch(() => undefined);
    if (body) return reply(res, 200, body, MIME[extname(candidate)] ?? "application/octet-stream");
  }
  reply(res, 404, "Not found");
}

export async function createGameServer({
  port = 0, host = "0.0.0.0", publicUrl, lanHost, basePath, tls, devMode = false, timerScale = 1, beatScale = 1,
  emptyRoomTtlMs = 5 * 60_000, inactiveAfterMs, wrongCodeBaseDelayMs = 250, pingIntervalMs = 15_000, trustProxy = false,
  staticPhoneDir = dist("phone"), staticScreenDir = dist("screen"), middleware,
}: GameServerOptions = {}) {
  const prefix = basePathOf({ basePath, publicUrl });
  const stripPrefix = (path: string): string | undefined => {
    if (!prefix) return path;
    if (path === prefix) return "";
    if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
    return undefined;
  };
  const rooms = new Map<string, Room>();
  const attemptsByAddress = new Map<string, Attempts>();
  const dev = devMode ? { devPresets: DEV_PRESETS, scenarios: listScenarios() } : undefined;

  const onRequest: RequestListener = (req, res) => {
    const url = urlOf(req);
    if (!url) return reply(res, 400, "Bad request");
    const { path, search } = url;
    if (path === "/health") return reply(res, 200, JSON.stringify({ ok: true, rooms: rooms.size }), "application/json");
    if (middleware) return middleware(req, res);
    if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "Method not allowed");
    if (prefix && (path === "/" || path === prefix)) {
      return void res.writeHead(302, { location: `${prefix}/${search}` }).end();
    }
    const local = stripPrefix(path);
    if (!local) return reply(res, 404, "Not found");
    if (local === "/health") return reply(res, 200, JSON.stringify({ ok: true, rooms: rooms.size }), "application/json");
    if (/^\/table(\.html$|\/|$)/.test(local)) return reply(res, 404, "Not found");
    if (local === "/phone") return void res.writeHead(302, { location: `${prefix}/phone/${search}` }).end();
    if (local.startsWith("/phone/")) return void sendFile(res, staticPhoneDir, local.slice("/phone".length));
    void sendFile(res, staticScreenDir, local);
  };
  const server = tls ? createTlsServer(tls, onRequest) : createServer(onRequest);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES * 8 });
  const alive = new WeakSet<WebSocket>();
  const pingTimer = pingIntervalMs > 0 ? setInterval(() => {
    for (const ws of sockets.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, pingIntervalMs) : undefined;
  pingTimer?.unref?.();

  server.on("upgrade", (req, socket, head) => {
    const path = urlOf(req)?.path;
    const local = path ? stripPrefix(path) : undefined;
    if (local === "/ws") sockets.handleUpgrade(req, socket, head, (ws) => connect(ws, addressOf(req)));
    // In dev mode, other upgrade paths belong to Vite HMR.
    else if (!middleware) socket.destroy();
  });

  function addressOf(req: IncomingMessage): string {
    if (trustProxy) {
      const cfIp = String(req.headers["cf-connecting-ip"] ?? "").trim();
      if (cfIp) return cfIp;
      const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress ?? "unknown";
  }

  function connect(ws: WebSocket, address: string) {
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
    const client: Client = { send: (message) => void (ws.readyState === ws.OPEN && ws.send(JSON.stringify(message))) };
    let room: Room | undefined;
    let queue = Promise.resolve();

    const refuse = (error: CodedError | undefined) => {
      if (error) client.send({ type: "error", code: error.code, reason: error.reason, ...(error.params && { params: error.params }) });
    };
    const enter = (next: Room) => {
      if (next !== room) room?.disconnect(client);
      room = next;
    };

    function admit(message: Extract<ClientMessage, { type: "join" | "rejoin" }>): boolean {
      if (ws.readyState !== ws.OPEN) return true;
      const next = rooms.get(message.code);
      if (!next) return false;
      if (message.type === "rejoin") {
        if (!next.rejoin(client, message.token)) return false;
      } else {
        const refused = next.join(client, message.name);
        if (refused) {
          refuse(refused);
          return true;
        }
      }
      enter(next);
      return true;
    }

    async function handle(message: ClientMessage): Promise<void> {
      if (ws.readyState !== ws.OPEN) return;
      switch (message.type) {
        case "create": {
          if (rooms.size >= MAX_ROOMS) return refuse({ code: "serverFull", reason: "The server is full. Try again later" });
          const code = freeCode();
          // Deterministic seed is restricted to dev mode.
          const next = new Room({ code, baseUrl, timerScale, beatScale, inactiveAfterMs, dev, seed: dev && message.seed }, client);
          rooms.set(code, next);
          return enter(next);
        }
        case "join":
        case "rejoin":
          return slowDown(address, () => admit(message), () => refuse({ code: "roomNotFound", reason: ROOM_NOT_FOUND }));
        case "leave": {
          if (!room) return refuse({ code: "joinFirst", reason: "Join a room first" });
          const refused = room.leaveLobby(client);
          if (refused) return refuse(refused);
          room = undefined;
          return;
        }
        case "dev_jump":
        case "dev_action":
          if (!dev) return refuse({ code: "devModeDisabled", reason: "Dev mode is disabled" });
      }
      refuse(room ? room.receive(client, message) : { code: "joinFirst", reason: "Join a room first" });
    }

    ws.on("message", (raw) => {
      const parsed = parseClientMessage(String(raw));
      queue = queue.then(() => (parsed.ok ? handle(parsed.message) : refuse({ code: parsed.code, reason: parsed.reason, ...(parsed.params && { params: parsed.params }) }))).catch((error) => {
        console.error(error);
        refuse({ code: "serverError", reason: "Something went wrong on the server" });
      });
    });
    ws.on("close", () => room?.disconnect(client));
    ws.on("error", () => {});
  }

  /** Serializes wrong room/token attempts per IP with exponential backoff. */
  function slowDown(address: string, attempt: () => boolean, onWrong: () => void): Promise<void> {
    const attempts = attemptsByAddress.get(address) ?? { wrong: 0, at: 0, queue: Promise.resolve() };
    attemptsByAddress.set(address, attempts);
    const run = attempts.queue.then(async () => {
      attempts.at = Date.now();
      if (attempt()) {
        attempts.wrong = 0;
        return;
      }
      attempts.wrong++;
      await sleep(Math.min(MAX_WRONG_CODE_DELAY_MS, wrongCodeBaseDelayMs * 2 ** (attempts.wrong - 1)), undefined, { ref: false });
      onWrong();
    });
    attempts.queue = run.catch(() => {});
    return run;
  }

  function freeCode(): string {
    const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
    return rooms.has(code) ? freeCode() : code;
  }

  const sweep = setInterval(() => {
    const expired = Date.now() - emptyRoomTtlMs;
    for (const [code, room] of rooms) {
      if (room.emptySince === undefined || room.emptySince > expired) continue;
      room.close();
      rooms.delete(code);
    }
    for (const [address, { at }] of attemptsByAddress) if (at < expired - MAX_WRONG_CODE_DELAY_MS) attemptsByAddress.delete(address);
  }, Math.max(25, Math.min(30_000, Math.floor(emptyRoomTtlMs / 4))));

  server.listen(port, host);
  await once(server, "listening").catch((error) => {
    clearInterval(sweep);
    clearInterval(pingTimer);
    throw error;
  });
  const listening = (server.address() as AddressInfo).port;
  const baseUrl = buildBaseUrl(listening, { publicUrl, lanHost, basePath: prefix, tls });

  return {
    server,
    port: listening,
    host,
    baseUrl,
    basePath: prefix,
    roomCount: () => rooms.size,
    hasRoom: (code: string) => rooms.has(code),
    async close() {
      clearInterval(sweep);
      clearInterval(pingTimer);
      for (const ws of sockets.clients) ws.terminate();
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
      for (const room of rooms.values()) room.close();
      rooms.clear();
    },
  };
}
