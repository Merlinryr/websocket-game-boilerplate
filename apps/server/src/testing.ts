import { once } from "node:events";
import type { ClientMessage, LobbyView, ServerMessage } from "@game/protocol";
import { chooseBotCommand, createRng, type GameView, type PlayerId, type PlayerView } from "@game/rules";
import { WebSocket } from "ws";
import { createGameServer, type GameServer, type GameServerOptions } from "./server.ts";

type MessageOf<Type extends ServerMessage["type"]> = Extract<ServerMessage, { type: Type }>;
type Received = ServerMessage & { receivedAt: number };

export const isGame = (view: LobbyView | GameView): view is GameView => "phase" in view;
export const isAt = (at: GameView["phase"]["at"]) => ({ view }: MessageOf<"view">) => isGame(view) && view.phase.at === at;

/** Real WebSocket test client whose `next` reads messages in arrival order. */
export class TestClient {
  readonly inbox: Received[] = [];
  onMessage: (message: ServerMessage) => void = () => {};
  private cursor = 0;
  private readonly socket: WebSocket;

  constructor({ port }: GameServer, headers: Record<string, string> = {}) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    this.socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as ServerMessage;
      this.inbox.push({ ...message, receivedAt: performance.now() });
      this.socket.emit("received");
      this.onMessage(message);
    });
  }

  async raw(text: string) {
    if (this.socket.readyState === WebSocket.CONNECTING) await once(this.socket, "open");
    this.socket.send(text);
  }

  send = (message: ClientMessage) => this.raw(JSON.stringify(message));

  async next<Type extends ServerMessage["type"]>(
    type: Type,
    matches: (message: MessageOf<Type>) => boolean = () => true,
  ): Promise<MessageOf<Type> & { receivedAt: number }> {
    const signal = AbortSignal.timeout(8000);
    for (;;) {
      while (this.cursor < this.inbox.length) {
        const message = this.inbox[this.cursor++]! as MessageOf<Type> & { receivedAt: number };
        if (message.type === type && matches(message)) return message;
      }
      await once(this.socket, "received", { signal }).catch(() => {
        throw new Error(`No "${type}" message arrived. Last: ${JSON.stringify(this.inbox.at(-1))?.slice(0, 300)}`);
      });
    }
  }

  skip() {
    this.cursor = this.inbox.length;
  }

  async view(at: GameView["phase"]["at"]) {
    const message = await this.next("view", isAt(at));
    return { ...message, view: message.view as PlayerView };
  }

  async close() {
    const closed = once(this.socket, "close");
    this.socket.close();
    await closed;
  }

  autoplay(seed: number) {
    const rng = createRng(seed);
    let me: PlayerId | undefined;
    this.onMessage = (message) => {
      if (message.type === "welcome") me = message.playerId;
      if (message.type === "beat" && message.roll?.pending.some((id) => id === me)) void this.send({ type: "roll" });
      if (message.type !== "view" || !isGame(message.view) || message.view.viewer === "screen") return;
      me = message.view.viewer;
      const command = chooseBotCommand(message.view, rng);
      if (command) void this.send(command);
    };
  }
}

export async function startServer(t: { after(done: () => Promise<void>): void }, options: GameServerOptions = {}) {
  const server = await createGameServer({ host: "127.0.0.1", lanHost: "127.0.0.1", ...options });
  t.after(() => server.close());
  return server;
}

export async function openRoom(server: GameServer, names: string[]) {
  const screen = new TestClient(server);
  await screen.send({ type: "create" });
  const { code, token } = await screen.next("welcome");
  const phones: { client: TestClient; token: string }[] = [];
  for (const name of names) {
    const client = new TestClient(server);
    await client.send({ type: "join", code, name });
    phones.push({ client, token: (await client.next("welcome")).token });
  }
  return { code, screen, token, phones };
}
