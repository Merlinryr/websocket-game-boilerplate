import type { PlayerId } from "@game/rules";
import type { ClientMessage, ServerMessage } from "./messages.ts";
import { parseServerMessage } from "./validate.ts";

export type LinkStatus = "connecting" | "open" | "reconnecting" | "closed";
export type LinkStorage = "local" | "session";
export type SessionCreds = { code: string; token: string; role: "screen" | "phone"; playerId?: PlayerId };
export type LinkOptions = {
  url: string;
  /** Without a key, the session lives in memory only. Links on the same page need different keys. */
  storageKey?: string;
  storage?: LinkStorage;
  probeMs?: number;
  onMessage: (msg: ServerMessage) => void;
  /** Called on each status change. The initial status is always "connecting". */
  onStatus?: (status: LinkStatus) => void;
  onOpen?: (hasSession: boolean) => void;
  reconnectBaseMs?: number;
  WebSocketImpl?: typeof WebSocket;
};
export type Link = {
  send: (msg: ClientMessage) => void;
  getSession: () => SessionCreds | null;
  clearSession: () => void;
  reconnectNow: () => void;
  close: () => void;
  status: () => LinkStatus;
};

const MAX_RECONNECT_MS = 5000;

/** Resolves a relative WebSocket path (e.g. `"ws"` or `"../ws"`) against the current page URL. */
export function resolveWsUrl(relative: string, base: string): string {
  const url = new URL(relative, base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function pickStorage(kind: LinkStorage): Storage | undefined {
  try {
    return kind === "session" ? globalThis.sessionStorage : globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** Storage can be absent (Node) or throw (Safari private mode). */
function load(key: string | undefined, kind: LinkStorage): SessionCreds | null {
  if (!key) return null;
  try {
    return JSON.parse(pickStorage(kind)?.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function store(session: SessionCreds | null, key: string | undefined, kind: LinkStorage) {
  if (!key) return;
  try {
    const area = pickStorage(kind);
    if (!area) return;
    if (session) area.setItem(key, JSON.stringify(session));
    else area.removeItem(key);
  } catch {}
}

export function createLink({
  url, storageKey, storage = "local", probeMs = 2500, onMessage, onStatus, onOpen,
  reconnectBaseMs = 250, WebSocketImpl = globalThis.WebSocket,
}: LinkOptions): Link {
  let status: LinkStatus = "connecting";
  let session = load(storageKey, storage);
  let queue: ClientMessage[] = [];
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let probeTimer: ReturnType<typeof setTimeout> | undefined;
  let socket = connect();

  function setStatus(next: LinkStatus) {
    if (next === status) return;
    status = next;
    onStatus?.(next);
  }

  function setSession(next: SessionCreds | null) {
    session = next;
    store(next, storageKey, storage);
  }

  function replaceSocket() {
    if (status === "closed") return;
    clearTimeout(retry);
    clearTimeout(probeTimer);
    probeTimer = undefined;
    attempt = 0;
    const old = socket;
    socket = connect();
    if (status === "open") setStatus("reconnecting");
    try { old.close(); } catch {}
  }

  function connect(): WebSocket {
    const next = new WebSocketImpl(url);
    next.addEventListener("open", () => {
      if (next !== socket || status === "closed") return;
      attempt = 0;
      const waiting = queue;
      queue = [];
      if (session) waiting.unshift({ type: "rejoin", code: session.code, token: session.token });
      for (const msg of waiting) next.send(JSON.stringify(msg));
      setStatus("open");
      onOpen?.(Boolean(session));
    });
    next.addEventListener("message", ({ data }) => {
      if (next !== socket || status === "closed") return;
      clearTimeout(probeTimer);
      probeTimer = undefined;
      const parsed = parseServerMessage(String(data));
      if (!parsed.ok) return console.warn(`Ignored a server message: ${parsed.reason}`);
      const { message } = parsed;
      if (message.type === "welcome") {
        const { code, token, role, playerId } = message;
        setSession({ code, token, role, playerId });
      }
      onMessage(message);
    });
    next.addEventListener("close", () => {
      if (next !== socket || status === "closed") return;
      clearTimeout(probeTimer);
      probeTimer = undefined;
      retry = setTimeout(() => { socket = connect(); }, Math.min(reconnectBaseMs * 2 ** attempt++, MAX_RECONNECT_MS));
      setStatus("reconnecting");
    });
    return next;
  }

  function onWake() {
    if (status === "closed") return;
    if (status === "reconnecting") return replaceSocket();
    if (status !== "open") return;
    if (typeof socket.readyState === "number" && socket.readyState !== 1) return replaceSocket();
    if (!session) return;
    try {
      socket.send(JSON.stringify({ type: "rejoin", code: session.code, token: session.token }));
    } catch {
      return replaceSocket();
    }
    clearTimeout(probeTimer);
    probeTimer = setTimeout(replaceSocket, probeMs);
  }

  const onVisible = () => {
    if (globalThis.document?.visibilityState === "visible") onWake();
  };

  globalThis.document?.addEventListener("visibilitychange", onVisible);
  globalThis.window?.addEventListener("pageshow", onWake);
  globalThis.window?.addEventListener("online", onWake);

  return {
    send(msg) {
      if (status === "open") socket.send(JSON.stringify(msg));
      // With a session, the next open sends its own rejoin.
      else if (status !== "closed" && !(msg.type === "rejoin" && session)) queue.push(msg);
    },
    getSession: () => session,
    clearSession: () => setSession(null),
    reconnectNow: replaceSocket,
    close() {
      clearTimeout(retry);
      clearTimeout(probeTimer);
      probeTimer = undefined;
      globalThis.document?.removeEventListener("visibilitychange", onVisible);
      globalThis.window?.removeEventListener("pageshow", onWake);
      globalThis.window?.removeEventListener("online", onWake);
      setStatus("closed");
      socket.close();
    },
    status: () => status,
  };
}
