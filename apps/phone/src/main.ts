import "@game/ui/theme.css";
import "./styles.css";
import {
  applyDocumentLang, createLink, detectLang, formatError, getMessages, MAX_NAME_LEN, saveLang,
  type ErrorCode, type ErrorParams, type Lang, type Link, type PlayerView, type ServerMessage,
} from "@game/protocol";
import { playerColor, playSound } from "@game/ui";
import { button } from "./components/atoms/button.ts";
import { el } from "./components/atoms/el.ts";
import { status } from "./components/atoms/status.ts";
import { langToggle } from "./components/molecules/langToggle.ts";
import { resolutionModal } from "./components/molecules/resolutionModal.ts";
import { soundToggle } from "./components/molecules/soundToggle.ts";
import { timerBar } from "./components/molecules/timerBar.ts";
import { toast } from "./components/molecules/toast.ts";
import { chooseView } from "./components/organisms/chooseView.ts";
import { discussView } from "./components/organisms/discussView.ts";
import { gameOverView } from "./components/organisms/gameOverView.ts";
import { joinView } from "./components/organisms/joinView.ts";
import { lobbyView } from "./components/organisms/lobbyView.ts";
import type { Context, Draft, Whisper } from "./context.ts";
import { phaseLabel } from "./utils/format.ts";
import { patch } from "./utils/patch.ts";

const params = new URLSearchParams(location.search);
const code = params.get("code")?.trim().toUpperCase().match(/^[A-Z]{4}$/)?.[0] ?? "";
const name = (params.get("name") ?? "").trim().slice(0, MAX_NAME_LEN);
let autojoin = params.get("autoconnect") === "1" && code !== "" && name !== "";

const slot = params.get("slot");
let lang: Lang = detectLang();
let t = getMessages(lang);
let last: Extract<ServerMessage, { type: "view" }> | null = null;
let lastError: { code: ErrorCode; params?: ErrorParams; reason: string } | null = null;
let endsAt: number | undefined;
let inBeat = false;
let draft: Draft = {};
let whispers: Whisper[] = [];
let shown = "";

const bar = timerBar(() => link.reconnectNow());
const toggle = langToggle(setLang);
const sound = soundToggle();
const beats = resolutionModal(() => link.send({ type: "roll" }));
const errors = toast("error", "alert");
const page = el("main");
const scoreName = el("span", { class: "my-name" });
const scoreValue = el("b");
const scoreChip = el("span", { class: "my-score", role: "status", "data-testid": "my-score" },
  el("i", { class: "swatch" }), scoreValue, scoreName);
const app = document.querySelector<HTMLElement>("#app")!;

app.append(
  el("header", { class: "topbar phone-bar" },
    el("div", { class: "phone-bar-row" }, scoreChip, bar.node, el("div", { class: "row header-actions" }, toggle.node, sound.node)),
    errors.node,
  ),
  page,
  beats.node,
);

applyDocumentLang(lang, t.phoneTitle);
toggle.update(lang, t);
sound.update(t);

let link = connect();
if (code && link.getSession()?.code !== code) link.clearSession();
draw();
setInterval(tick, 250);

function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  t = getMessages(lang);
  saveLang(lang);
  applyDocumentLang(lang, t.phoneTitle);
  toggle.update(lang, t);
  sound.update(t);
  if (lastError && errors.node.childNodes.length) {
    errors.show([formatError(lang, lastError.code, lastError.params, lastError.reason)], t.common.dismiss);
  }
  beats.relabel(t, lang);
  draw();
}

function connect(): Link {
  return createLink({
    url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
    storageKey: `game-phone-${slot ?? "main"}`,
    storage: slot ? "session" : "local",
    onMessage: receive,
    onStatus: (nextStatus) => {
      if (nextStatus !== "open") beats.retry();
      tick();
    },
    onOpen: (hasSession) => {
      if (autojoin && !hasSession) link.send({ type: "join", code, name });
    },
  });
}

function forget() {
  link.clearSession();
  last = null;
  beats.close();
  endsAt = undefined;
  inBeat = false;
  whispers = [];
  syncInert();
}

function syncInert() {
  page.inert = inBeat || (Boolean(last) && link.status() !== "open");
}

function leave() {
  if (last && "at" in last.view && link.status() === "open") link.send({ type: "leave" });
  forget();
  autojoin = false;
  link.close();
  link = connect();
  draw();
}

function receive(message: ServerMessage) {
  switch (message.type) {
    case "welcome":
      params.set("code", message.code);
      history.replaceState(null, "", `?${params}`);
      break;
    case "view": {
      const { view, timeLeftMs } = message;
      last = message;
      inBeat = false;
      beats.close();
      syncInert();
      endsAt = timeLeftMs === undefined ? undefined : Date.now() + timeLeftMs;
      draft.ready = undefined;
      if ("at" in view) whispers = [];
      break;
    }
    case "beat": {
      const view = last?.view;
      inBeat = true;
      syncInert();
      endsAt = undefined;
      if (view && "me" in view) beats.show(message, t, lang, view);
      tick();
      return;
    }
    case "whisper":
      whispers = [{ round: last && "round" in last.view ? last.view.round : 0, fromName: message.fromName, text: message.text }, ...whispers];
      break;
    case "error":
      lastError = { code: message.code, params: message.params, reason: message.reason };
      errors.show([formatError(lang, message.code, message.params, message.reason)], t.common.dismiss);
      playSound("error");
      // Keep `inBeat` locked on error; only the next view or lost seat unlocks the page.
      beats.retry();
      if (message.code === "roomNotFound") forget();
  }
  draw();
}

function gamePage(view: PlayerView): HTMLElement {
  const context: Context = {
    lang, t, view, draft, whispers,
    send: (message) => link.send(message),
    change(next) {
      Object.assign(draft, next);
      draw();
    },
  };
  switch (view.phase.at) {
    case "discuss": return discussView(context);
    case "choose": return chooseView(context);
    case "over": return gameOverView(context, view.phase);
  }
}

function currentPage(): HTMLElement {
  const view = last?.view;
  if (view && "at" in view) return lobbyView(t, view, link.getSession()?.playerId, leave);
  if (view && "me" in view) return gamePage(view);
  if (!link.getSession()) return joinView(t, code, name, (message) => link.send(message));
  return el("section", { class: "view-shell", "data-testid": "wait-view" },
    status(t.phone.goingToSeat),
    button({ testid: "leave", onclick: leave }, t.phone.leave),
  );
}

function pageKey(): string {
  const view = last?.view;
  if (!view) return link.getSession() ? "wait" : "join";
  if ("at" in view) return view.at;
  return `${view.round}:${view.phase.at}`;
}

function draw() {
  const key = pageKey();
  if (key === shown && page.firstChild) patch(page.firstChild, currentPage());
  else {
    shown = key;
    draft = {};
    page.replaceChildren(currentPage());
    scrollTo(0, 0);
  }
  tick();
}

function tick() {
  const view = last?.view;
  const paused = last?.paused ?? false;
  const me = view && "me" in view ? view.me : undefined;
  syncInert();
  app.style.setProperty("--team", me ? playerColor(me.id) : "");
  scoreChip.hidden = !me;
  if (me) {
    const scoreText = String(me.score);
    if (scoreValue.textContent !== scoreText || scoreName.textContent !== me.name) {
      scoreValue.textContent = scoreText;
      scoreName.textContent = me.name;
      scoreChip.setAttribute("aria-label", `${me.name}: ${t.common.score(me.score)}`);
    }
  }
  bar.update({
    t,
    label: !view ? t.appName : "at" in view ? t.phases.lobby : "me" in view ? phaseLabel(t, view) : "",
    link: link.status(),
    paused,
    leftMs: paused ? last?.timeLeftMs : endsAt && endsAt - Date.now(),
  });
}
