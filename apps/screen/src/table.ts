import "./styles.css";
import { MAX_PLAYERS, MIN_PLAYERS, type BotKind, type LobbyView } from "@game/protocol";
import { button } from "./components/atoms/button.ts";
import { el } from "./components/atoms/el.ts";
import { devPanel } from "./components/organisms/devPanel.ts";
import { startScreen } from "./screen.ts";

type Role = "human" | BotKind;
const ROLES: Record<Role, string> = {
  human: "Human",
  random: "Bot (random)",
  bold: "Bot (bold)",
  cautious: "Bot (cautious)",
};
const NAMES = ["Ana", "Ben", "Chloe", "Dan", "Eve", "Finn"];

const saved = (new URLSearchParams(location.search).get("seats") ?? "").split(",").filter((role): role is Role => Object.hasOwn(ROLES, role));
let seats: Role[] = saved.length >= MIN_PLAYERS && saved.length <= MAX_PLAYERS ? saved : ["human", "human", "human"];
let code = "";
let lobby: LobbyView | undefined;

const board = el("main", { id: "board" });
const phones = el("div", { class: "table-phones", "data-testid": "phones" });
const roles = el("div", { class: "row" });
const counts = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i);
const count = el("select", {
  "data-testid": "seat-count",
  change: () => {
    setSeats(Array.from({ length: Number(count.value) }, (_, i) => seats[i] ?? "human"));
    drawRoles();
  },
}, counts.map((n) => el("option", { value: n, selected: n === seats.length }, String(n))));
const start = button("Start Game", "table-start", () => send({ type: "start" }), { class: "btn-primary", disabled: true });

const { send, getSnapshot } = startScreen({
  board,
  storageKey: "game-table-screen",
  storage: "session",
  onView(msg, roomCode) {
    lobby = "at" in msg.view ? msg.view : undefined;
    updateStart();
    panel.update(msg);
    if (roomCode === code) return;
    code = roomCode;
    drawPhones();
    syncBots();
  },
});
const panel = devPanel(send, "Timers and steps", getSnapshot);
panel.node.open = true;

function updateStart() {
  start.disabled = !lobby || lobby.players.length < seats.length;
}

function setSeats(next: Role[]) {
  seats = next;
  history.replaceState(null, "", `?seats=${seats.join()}`);
  updateStart();
  drawPhones();
  syncBots();
}

function drawRoles() {
  roles.replaceChildren(...seats.map((role, seat) => {
    const select: HTMLSelectElement = el("select", {
      "data-testid": `role-${seat}`,
      change: () => setSeats(seats.with(seat, select.value as Role)),
    }, Object.entries(ROLES).map(([value, label]) => el("option", { value, selected: value === role }, label)));
    return el("label", { class: "row" }, [el("span", {}, `Seat ${seat + 1}`), select]);
  }));
}

function drawPhones(autoconnect = false) {
  if (!code) return;
  phones.replaceChildren(...seats.map((role, seat) => {
    const slot = `table-${seat}`;
    const name = NAMES[seat]!;
    if (role !== "human") return el("div", { class: "panel", "data-slot": slot }, [el("h3", {}, `Seat ${seat + 1}`), el("p", {}, ROLES[role])]);
    const query = new URLSearchParams({ slot, code, name, ...(autoconnect && { autoconnect: "1" }) });
    return el("iframe", { src: `./phone/?${query}`, title: `Phone of ${name}`, "data-slot": slot });
  }));
}

function syncBots() {
  if (!lobby) return;
  const missing = seats.filter((role) => role !== "human");
  for (const { id, bot } of lobby.players.toReversed()) {
    if (!bot) continue;
    const index = missing.indexOf(bot);
    if (index < 0) send({ type: "removeBot", playerId: id });
    else missing.splice(index, 1);
  }
  for (const kind of missing) send({ type: "addBot", kind });
}

drawRoles();
document.getElementById("table-app")!.append(
  board,
  el("section", { class: "table-toolbar" }, [
    el("div", { class: "row" }, [
      el("label", { class: "row" }, [el("span", {}, "Seats"), count]),
      button("Join All Human Seats", "table-join", () => {
        drawPhones(true);
        syncBots();
      }, { class: "btn-primary" }),
      start,
    ]),
    roles,
    panel.node,
  ]),
  phones,
);
