import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createLink, ROOM_NOT_FOUND, type ClientMessage, type GameView, type LobbyView, type ServerMessage } from "@game/protocol";
import { parseRuleCommand } from "@game/rules";
import { describe, HELP, showView } from "./console.ts";

type View = LobbyView | GameView;
type Seats = Record<string, { code: string; token: string }>;

const DEFAULT_URL = "ws://localhost:3000/ws";
const SEATS = join(tmpdir(), "game-boilerplate-tokens.json");

export const ONLINE_HELP = `${HELP.slice(0, HELP.indexOf("Commands of the table"))}  whisper <player> <text>                    during Discuss, only this player reads it
  roll                                       throw your die during reveal
Enter: show the game · help · quit`;

function parseWhisper(rest: string, view: View | undefined): ClientMessage {
  const [target] = (view?.players ?? [])
    .filter(({ name }) => `${rest} `.toLowerCase().startsWith(`${name} `.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length);
  if (!target) throw new Error(rest ? `Unknown player in "${rest}"` : "Write: whisper <player> <text>");
  const text = rest.slice(target.name.length).trim();
  if (!text) throw new Error(`Write your message after the name: whisper ${target.name} <text>`);
  return { type: "whisper", to: target.id, text };
}

export function parseOnlineCommand(line: string, view: View | undefined): ClientMessage | "help" | "redraw" {
  const text = line.trim();
  const [verb = "", ...args] = text.toLowerCase().split(/\s+/);
  switch (verb) {
    case "": return "redraw";
    case "help": return "help";
    case "roll": return { type: "roll" };
    case "whisper": return parseWhisper(text.slice(verb.length).trim(), view);
    default: return parseRuleCommand(verb, args);
  }
}

function readSeats(): Seats {
  try {
    return JSON.parse(readFileSync(SEATS, "utf8"));
  } catch {
    return {};
  }
}

const writeSeats = (seats: Seats) => writeFileSync(SEATS, JSON.stringify(seats), { mode: 0o600 });

const draw = (view: View) => "phase" in view ? showView(view) : [
  `Room ${view.code}, waiting for the main screen to start`,
  ...view.players.map(({ name, bot, connected }) => `  ${name}${bot ? ` [bot: ${bot}]` : connected ? "" : " (disconnected)"}`),
].join("\n");

export async function runOnline({ code: anyCase, name = "player", url = DEFAULT_URL, token: given }: { code: string; name?: string; url?: string; token?: string }) {
  const code = anyCase.trim().toUpperCase();
  const seat = `${url}|${code}|${name.toLowerCase()}`;
  const again = `pnpm play --online ${code} --name ${/^[\w-]+$/.test(name) ? name : JSON.stringify(name)}${url === DEFAULT_URL ? "" : ` --url ${url}`}`;
  let token = given ?? readSeats()[seat]?.token;
  let view: View | undefined;

  const input = createInterface({ input: process.stdin, output: process.stdout, prompt: "\n> " });
  input.once("close", () => link.close());
  const print = (text: string) => {
    console.log(text);
    if (link.status() !== "closed") input.prompt(true);
  };

  function refused(reason: string) {
    if (link.getSession() && reason !== ROOM_NOT_FOUND) return print(`\n✗ ${reason}`);
    console.log(`\n✗ ${reason}`);
    if (token) {
      const seats = readSeats();
      if (seats[seat]?.token === token) {
        delete seats[seat];
        writeSeats(seats);
      }
      console.log(`Your seat in room ${code} is not available. To join as a new player: ${again}`);
    }
    process.exitCode = 1;
    input.close();
  }

  function receive(message: ServerMessage) {
    if (link.status() === "closed") return;
    switch (message.type) {
      case "welcome":
        token = message.token;
        writeSeats({ ...readSeats(), [seat]: { code, token } });
        return print(`Rejoin later: ${again} --token ${token}`);
      case "view":
        view = message.view;
        return print(`\n${draw(view)}`);
      case "beat": {
        const { roll } = message;
        if (!roll?.pending.length) {
          return print(message.events.map((event) => describe(view as GameView, event)).join("\n"));
        }
        const me = view && "viewer" in view ? view.viewer : undefined;
        return print(roll.pending.some((id) => id === me)
          ? "\nType roll to throw your die"
          : `\nWaiting for rolls from ${roll.pending.map((id) => view!.players[id]!.name).join(", ")}`);
      }
      case "whisper": return print(`\n[Whisper from ${message.fromName}]: ${message.text}`);
      case "error": return refused(message.reason);
    }
  }

  console.log(ONLINE_HELP);
  const link = createLink({
    url,
    onMessage: receive,
    onStatus: (status) => {
      if (status === "reconnecting") print(`\nNo connection to ${url}. Trying again...`);
    },
    onOpen: (hasSession) => {
      if (!hasSession) link.send(token ? { type: "rejoin", code, token } : { type: "join", code, name });
    },
  });

  for await (const line of input) {
    if (line.trim().toLowerCase() === "quit") break;
    try {
      const command = parseOnlineCommand(line, view);
      if (command === "help") print(ONLINE_HELP);
      else if (command === "redraw") print(view ? draw(view) : "Not in the room yet");
      else if (link.status() !== "open" || !view) throw new Error("Not connected yet. Try again in a moment");
      else {
        link.send(command);
        input.prompt(true);
      }
    } catch (error) {
      print(`✗ ${(error as Error).message}`);
    }
  }
  input.close();
}
