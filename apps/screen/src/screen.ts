import {
  applyDocumentLang, createLink, detectLang, formatError, getMessages, saveLang,
  type ErrorCode, type ErrorParams, type GameEvent, type GameView, type Lang, type Link, type LinkStatus, type LinkStorage, type LobbyView, type Messages, type PlayerId, type ServerMessage, type TimerMode,
} from "@game/protocol";
import { playSound } from "@game/ui";
import { button } from "./components/atoms/button.ts";
import { countdown } from "./components/atoms/countdown.ts";
import { el } from "./components/atoms/el.ts";
import { langToggle } from "./components/molecules/langToggle.ts";
import { rulesConfig } from "./components/molecules/rulesConfig.ts";
import { soundToggle } from "./components/molecules/soundToggle.ts";
import { beatBanner } from "./components/organisms/beatBanner.ts";
import { commandBar, gameBoard } from "./components/organisms/gameBoard.ts";
import { lobbyBoard } from "./components/organisms/lobbyBoard.ts";
import { textLog } from "./components/organisms/textLog.ts";
import { diffViews } from "./utils/boardDiff.ts";
import { formatCountdown, formatEvent } from "./utils/format.ts";

export type ViewMessage = Extract<ServerMessage, { type: "view" }>;
export type DebugSnapshot = {
  capturedAt: string;
  code: string;
  seed?: number;
  paused: boolean;
  timerMode?: TimerMode;
  timeLeftMs?: number;
  inactive?: PlayerId[];
  view?: LobbyView | GameView;
  logEvents: GameEvent[];
};
type Options = {
  board: HTMLElement;
  storageKey: string;
  storage?: LinkStorage;
  /** Broadcast mode hides host controls after the lobby. */
  broadcast?: boolean;
  onView: (msg: ViewMessage, code: string, t: Messages) => void;
  onBeat?: (events: GameEvent[], durationMs: number) => void;
};

/** Connects one main screen session and draws inside `board`. Shared by `/` and `/table`. */
export function startScreen({ board, storageKey, storage = "local", broadcast = false, onView, onBeat }: Options): { send: Link["send"]; getSnapshot: () => DebugSnapshot } {
  let lang: Lang = detectLang();
  let t = getMessages(lang);
  let lastMsg: ViewMessage | undefined;
  let prevGameView: GameView | undefined;
  let lastStatus: LinkStatus = "connecting";
  let lastError: { code: ErrorCode; params?: ErrorParams; reason: string } | undefined;
  let logEvents: GameEvent[] = [];
  let lastBeat: { events: GameEvent[]; pending: PlayerId[]; expiresAt: number } | undefined;
  let logged = "";
  let resendable = "";
  let players: { name: string }[] = [];
  let code = "";

  const notice = el("p", { class: "notice", role: "status", "data-testid": "notice" });
  const banner = beatBanner();
  const page = el("div", { class: "page" });
  const log = textLog(!broadcast);
  const clock = countdown();
  const toggle = langToggle(setLang);
  const sound = soundToggle();
  const setup = rulesConfig((message) => link.send(message));
  const crest = el("span", { class: "crest" });
  const headline = el("div", { class: "headline" });
  const topBar = el("div", { class: "topbar screen-bar" }, [
    crest,
    broadcast && headline,
    el("div", { class: "row" }, [toggle.node, sound.node]),
  ]);

  board.dataset.mode = "lobby";
  board.replaceChildren(topBar, notice, banner.node, el("div", { class: "deck" }, [page, log.node]));
  syncLabels();

  function syncLabels() {
    applyDocumentLang(lang, t.screenTitle);
    crest.textContent = t.screenTitle;
    toggle.update(lang, t);
    sound.update(t);
    log.updateLabels(t);
    if (lastError) notice.textContent = formatError(lang, lastError.code, lastError.params, lastError.reason);
    else if (lastStatus === "connecting") notice.textContent = t.link.connecting;
    else if (lastStatus !== "open") notice.textContent = t.link.screenReconnecting;
    else notice.textContent = "";
  }

  function setLang(next: Lang) {
    if (next === lang) return;
    lang = next;
    t = getMessages(lang);
    saveLang(lang);
    syncLabels();
    if (logEvents.length) log.replace(logEvents.map((event) => formatEvent(t, lang, event, players)).filter(Boolean));
    if (lastMsg) draw(lastMsg);
    if (banner.node.childNodes.length) playBeat();
  }

  function playBeat() {
    if (!lastBeat || !lastMsg) return;
    const { events, pending, expiresAt } = lastBeat;
    const left = pending.length ? undefined : expiresAt - Date.now();
    if (!banner.showEvents(t, lang, events, players, pending, left)) {
      delete board.dataset.stage;
      return;
    }
    board.dataset.stage = "beat";
    onBeat?.(events, left ?? 0);
  }

  function endBeat() {
    banner.clear();
    lastBeat = undefined;
    delete board.dataset.stage;
  }

  function resetLog() {
    logEvents = [];
    log.clear();
  }

  const link = createLink({
    url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
    storageKey,
    storage,
    onStatus(status) {
      lastStatus = status;
      lastError = undefined;
      syncLabels();
    },
    onOpen: (hasSession) => { if (!hasSession) link.send({ type: "create" }); },
    onMessage(msg) {
      switch (msg.type) {
        case "welcome":
          code = msg.code;
          return;
        case "view": {
          const same = !("at" in msg.view) && JSON.stringify(msg.view) === JSON.stringify(lastMsg?.view);
          if (!same || !banner.node.childNodes.length) endBeat();
          lastMsg = msg;
          resendable = logged;
          return draw(msg);
        }
        case "beat": {
          const pending = msg.roll?.pending ?? [];
          lastBeat = { events: msg.events, pending, expiresAt: Date.now() + msg.durationMs };
          clock.hold("");
          playBeat();
          if (!pending.length) playSound("reveal");
          if (pending.length) return;
          const signature = JSON.stringify(msg.events);
          const repeat = signature === resendable;
          logged = signature;
          resendable = "";
          if (repeat) return;
          logEvents.push(...msg.events);
          return log.add(msg.events.map((event) => formatEvent(t, lang, event, players)).filter(Boolean));
        }
        case "error":
          if (msg.code !== "roomNotFound") {
            lastError = { code: msg.code, params: msg.params, reason: msg.reason };
            notice.textContent = formatError(lang, msg.code, msg.params, msg.reason);
          } else {
            lastError = undefined;
            link.clearSession();
            link.send({ type: "create" });
          }
      }
    },
  });

  function setClock({ timeLeftMs, paused, timerMode }: ViewMessage) {
    if (paused) clock.hold(timeLeftMs === undefined ? t.link.paused : t.link.pausedAt(formatCountdown(timeLeftMs)));
    else if (timerMode === "frozen") clock.hold(t.link.frozen);
    else if (timeLeftMs === undefined) clock.hold("");
    else clock.run(timeLeftMs);
  }

  function draw(msg: ViewMessage) {
    const { view, paused } = msg;
    const focused = page.contains(document.activeElement) && document.activeElement?.getAttribute("data-testid");
    if ("at" in view && view.players.length > players.length) playSound("join");
    players = view.players;
    lastError = undefined;
    notice.textContent = lastStatus === "open" ? "" : notice.textContent;
    board.dataset.mode = "at" in view ? "lobby" : "game";
    if ("at" in view) {
      prevGameView = undefined;
      resetLog();
      headline.replaceChildren();
      page.replaceChildren(lobbyBoard(t, lang, view, link.send, setup.update(t, view.config)));
    } else {
      if (prevGameView?.phase.at === "over" && view.phase.at !== "over") resetLog();
      const delta = diffViews(prevGameView, view);
      prevGameView = view;
      if (!delta.phaseChanged && delta.newlyReady.size) playSound("ready");
      setClock(msg);
      const header = commandBar(t, view, clock.node, !broadcast && view.phase.at !== "over"
        && button(paused ? t.screen.resume : t.screen.pause, "pause-btn", () => link.send({ type: "pause", paused: !paused })));
      if (broadcast) headline.replaceChildren(header);
      page.replaceChildren(gameBoard(t, view, link.send, !broadcast && header, msg.inactive));
    }
    if (focused) page.querySelector<HTMLElement>(`[data-testid="${focused}"]`)?.focus();
    onView(msg, code, t);
  }

  return {
    send: link.send,
    getSnapshot: () => ({
      capturedAt: new Date().toISOString(),
      code,
      ...(lastMsg?.devSeed !== undefined && { seed: lastMsg.devSeed }),
      paused: lastMsg?.paused ?? false,
      ...(lastMsg?.timerMode && { timerMode: lastMsg.timerMode }),
      ...(lastMsg?.timeLeftMs !== undefined && { timeLeftMs: lastMsg.timeLeftMs }),
      ...(lastMsg?.inactive && { inactive: lastMsg.inactive }),
      ...(lastMsg && { view: lastMsg.view }),
      logEvents: [...logEvents],
    }),
  };
}
