import { randomBytes, randomInt } from "node:crypto";
import {
  scaleBeats, scaleMs, TIMERS,
  type BeatKey, type ClientMessage, type CodedError, type DevPresetInfo, type ErrorCode, type ErrorParams, type LobbyView, type RollPrompt,
  type ServerMessage, type TimerMode,
} from "@game/protocol";
import {
  apply, chooseBotCommand, chooseIdleCommand, configValid, createRng, DEFAULT_CONFIG, expire, filterEvents, MAX_PLAYERS, MIN_PLAYERS, newGame, viewFor,
  type BotKind, type Command, type GameEvent, type PlayerId, type State, type Step,
} from "@game/rules";
import { buildPresetState } from "./devPresets.ts";
import { buildJoinUrl } from "./network.ts";
import { diceOf, maskDice } from "./rolls.ts";

export type Client = { send(message: ServerMessage): void };
type RoomMessage = Exclude<ClientMessage, { type: "create" | "join" | "rejoin" | "leave" }>;
type RoomOptions = {
  code: string;
  baseUrl: string;
  timerScale: number;
  beatScale: number;
  /** Delay from disconnect before a human player is marked inactive. */
  inactiveAfterMs?: number;
  seed?: number;
  /** Populated only in dev mode. */
  dev?: { devPresets: DevPresetInfo[]; scenarios: string[] };
};

type Viewer = "screen" | PlayerId;
/** A human seat owns a token; a bot seat owns a kind. */
type Seat = { name: string; token?: string; client?: Client; bot?: BotKind; inactive?: boolean; awayTimer?: NodeJS.Timeout };
/** While `roll.pending` is non-empty, the beat has no clock and waits for throws. */
type Beat = { key: BeatKey; events: GameEvent[]; roll?: RollPrompt };
type Game =
  | { mode: "lobby" }
  /** `shown` trails `state` while beats play so scores and bonuses never appear early. */
  | { mode: "playing"; state: State; shown: State; beats: Beat[] };
type Clock = { leftMs: number; startedAt: number; timer?: NodeJS.Timeout; done: () => void };

const FAST = 0.15;
const BOT_NAMES = ["Alex", "Blake", "Casey", "Drew", "Emery", "Finley"];
const BOT_WHISPER = "I am going low this round. Want to stay safe?";
const err = (code: ErrorCode, reason: string, params?: ErrorParams): CodedError =>
  params ? { code, reason, params } : { code, reason };
const NOT_STARTED = err("gameNotStarted", "The game has not started");
const STARTED = err("gameAlreadyStarted", "The game has already started");

const BEAT_OF: Record<GameEvent["type"], BeatKey> = {
  round: "round",
  reveal: "reveal",
  scored: "scored",
  secretBonus: "scored",
  over: "over",
};

function splitBeats(events: GameEvent[]): Beat[] {
  const beats: Beat[] = [];
  for (const event of events) {
    const key = BEAT_OF[event.type];
    const last = beats.at(-1);
    if (event.type === "secretBonus" && last?.key === "scored") {
      last.events.push(event);
    } else {
      beats.push({ key, events: [event] });
    }
  }
  return beats;
}

const newToken = () => randomBytes(16).toString("hex");
const randomSeed = () => randomInt(2 ** 31);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const botName = (taken: string[]) => BOT_NAMES.find((name) => !taken.some((other) => sameName(name, other)))!;
const stageOf = ({ round, phase }: State) => `${round} ${phase.at}`;

/** Authoritative state holder for one game room. */
export class Room {
  /** Set while no client socket is connected. */
  emptySince: number | undefined;
  private readonly options: RoomOptions;
  private readonly rng = createRng(randomSeed());
  private readonly screen: { token: string; client?: Client } = { token: newToken() };
  private seats: Seat[] = [];
  private game: Game = { mode: "lobby" };
  private config = DEFAULT_CONFIG;
  private timerMode: TimerMode = "normal";
  private pausedByScreen = false;
  private seed: number | undefined;
  private clock: Clock | undefined;
  private botTimer: NodeJS.Timeout | undefined;

  constructor(options: RoomOptions, screen: Client) {
    this.options = options;
    this.connect("screen", screen);
  }

  join(client: Client, name: string): CodedError | undefined {
    if (this.game.mode === "playing") return STARTED;
    const existing = this.seats.findIndex((seat) => sameName(seat.name, name));
    if (existing >= 0) {
      const seat = this.seats[existing]!;
      if (!seat.bot && !seat.client) {
        seat.token = newToken();
        this.connect(existing, client);
        return;
      }
      return err("nameTaken", "This name is taken");
    }
    if (this.seats.length >= MAX_PLAYERS) return err("roomFull", "The room is full");
    this.seats.push({ name, token: newToken() });
    this.connect(this.seats.length - 1, client);
  }

  rejoin(client: Client, token: string): boolean {
    const viewer = token === this.screen.token ? "screen" : this.seats.findIndex((seat) => seat.token === token);
    if (viewer === -1) return false;
    this.connect(viewer, client);
    return true;
  }

  leaveLobby(client: Client): CodedError | undefined {
    const viewer = this.viewerOf(client);
    if (viewer === undefined) return err("joinFirst", "Join a room first");
    if (viewer === "screen") return err("playerOnly", "Only a player can do this");
    if (this.game.mode !== "lobby") return STARTED;
    const seat = this.seats[viewer]!;
    clearTimeout(seat.awayTimer);
    this.reseat(this.seats.filter((_, id) => id !== viewer));
    if (!this.viewers().length) this.emptySince = Date.now();
    this.broadcast();
  }

  disconnect(client: Client) {
    const viewer = this.viewerOf(client);
    if (viewer === undefined) return;
    this.leave(viewer);
    if (!this.viewers().length) this.emptySince = Date.now();
    this.connectionChanged(viewer);
    if (viewer !== "screen") this.throwDice([viewer]);
  }

  receive(client: Client, message: RoomMessage): CodedError | undefined {
    const viewer = this.viewerOf(client);
    if (viewer === undefined) return err("joinFirst", "Join a room first");
    switch (message.type) {
      case "start":
      case "pause":
      case "addBot":
      case "removeBot":
      case "configure":
        return viewer === "screen" ? this.control(message) : err("screenOnly", "Only the main screen can do this");
      case "dev_jump": return this.jump(message.preset);
      case "dev_action": return this.devAction(message);
    }
    if (message.type === "restart") return this.restart(message.toLobby);
    if (viewer === "screen") return err("playerOnly", "Only a player can do this");
    switch (message.type) {
      case "whisper": return this.whisper(viewer, message.to, message.text);
      case "roll": return this.roll(viewer);
      default: return this.play(viewer, message);
    }
  }

  close() {
    this.stopClock();
    clearTimeout(this.botTimer);
    for (const seat of this.seats) clearTimeout(seat.awayTimer);
  }

  private holder(viewer: Viewer) {
    return viewer === "screen" ? this.screen : this.seats[viewer];
  }

  private viewers(): Viewer[] {
    return (["screen", ...this.seats.keys()] as Viewer[]).filter((viewer) => this.holder(viewer)?.client);
  }

  private viewerOf(client: Client) {
    return this.viewers().find((viewer) => this.holder(viewer)!.client === client);
  }

  /** Replaces any older socket holding the same seat/token. */
  private connect(viewer: Viewer, client: Client) {
    const old = this.viewerOf(client);
    if (old !== undefined) this.leave(old);
    const seat = viewer === "screen" ? undefined : this.seats[viewer]!;
    clearTimeout(seat?.awayTimer);
    if (seat?.inactive) this.setInactive(seat, false);
    this.holder(viewer)!.client = client;
    this.emptySince = undefined;
    this.welcome(viewer);
    if (!this.connectionChanged(viewer)) this.sendView(viewer);
    if (this.game.mode === "playing" && this.game.beats[0]) {
      const [beat] = this.game.beats;
      this.sendBeat(viewer, beat, beat.roll?.pending.length ? this.duration(beat) : this.timeLeft());
    }
    this.wakeBots();
  }

  private leave(viewer: Viewer) {
    delete this.holder(viewer)!.client;
    if (viewer === "screen") return;
    const seat = this.seats[viewer]!;
    clearTimeout(seat.awayTimer);
    seat.awayTimer = setTimeout(() => {
      this.setInactive(seat, true);
      this.wakeBots();
    }, this.options.inactiveAfterMs ?? 60_000).unref();
  }

  private get inactive(): PlayerId[] {
    return [...this.seats.keys()].filter((id) => this.seats[id]!.inactive);
  }

  private setInactive(seat: Seat, inactive: boolean) {
    seat.inactive = inactive;
    const { game } = this;
    if (game.mode === "playing") {
      game.state = { ...game.state, inactive: this.inactive };
      if (!game.beats.length) {
        game.shown = game.state;
        return this.broadcast();
      }
    }
    // Avoid sending a view to phones mid-beat so their reveal modal stays intact.
    this.sendView("screen");
  }

  /** Lobby updates everyone; playing updates everyone only when the main screen connects/disconnects. */
  private connectionChanged(viewer: Viewer): boolean {
    if (this.game.mode === "playing" && viewer !== "screen") return false;
    this.pauseChanged();
    return true;
  }

  private welcome(viewer: Viewer) {
    const { token, client } = this.holder(viewer)!;
    if (!token || !client) return;
    client.send({
      type: "welcome", code: this.options.code, token,
      ...(viewer === "screen" ? { role: "screen" } : { role: "phone", playerId: viewer }),
    });
  }

  /** Seat index is the player ID, so shifted phones get an updated welcome. */
  private reseat(seats: Seat[]) {
    const before = this.seats;
    this.seats = seats;
    for (const [id, seat] of seats.entries()) if (before[id] !== seat) this.welcome(id);
  }

  private send(viewer: Viewer, message: ServerMessage) {
    this.holder(viewer)?.client?.send(message);
  }

  private broadcast() {
    for (const viewer of this.viewers()) this.sendView(viewer);
  }

  private sendView(viewer: Viewer) {
    const { game, clock, timerMode, paused } = this;
    const timed = Boolean(clock && game.mode === "playing" && !game.beats.length);
    this.send(viewer, {
      type: "view",
      view: game.mode === "lobby" ? this.lobbyView() : viewFor(game.shown, viewer),
      ...(timed && { timeLeftMs: this.timeLeft() }),
      paused, timerMode,
      inactive: this.inactive,
      ...(this.options.dev && this.seed !== undefined && { devSeed: this.seed }),
      ...this.options.dev,
    });
  }

  private lobbyView(): LobbyView {
    const { baseUrl, code } = this.options;
    return {
      at: "lobby",
      code,
      players: this.seats.map(({ name, bot, client }, id) => ({ id, name, ...(bot && { bot }), connected: Boolean(bot || client) })),
      localUrl: buildJoinUrl(baseUrl, code),
      config: this.config,
    };
  }

  private sendBeat(viewer: Viewer, beat: Beat, durationMs: number) {
    const { roll } = beat;
    const events = filterEvents(maskDice(beat.events, roll?.pending ?? []), viewer);
    if (events.length) this.send(viewer, { type: "beat", events, durationMs, ...(roll && { roll }) });
  }

  // Single clock: drives either the current beat or the current phase, never both.

  private get paused() {
    return this.pausedByScreen || !this.screen.client;
  }

  private get speed() {
    return this.timerMode === "fast" ? FAST : 1;
  }

  private timeLeft(): number {
    if (!this.clock) return 0;
    const { leftMs, startedAt, timer } = this.clock;
    return timer ? Math.max(0, leftMs - (Date.now() - startedAt)) : leftMs;
  }

  private setClock(leftMs: number, done: () => void) {
    this.stopClock();
    this.clock = { leftMs, startedAt: 0, done };
    this.runClock();
  }

  private stopClock() {
    clearTimeout(this.clock?.timer);
    this.clock = undefined;
  }

  private runClock() {
    const { clock } = this;
    if (!clock || clock.timer || this.paused) return;
    clock.startedAt = Date.now();
    clock.timer = setTimeout(() => this.ring(), clock.leftMs);
  }

  private ring() {
    const done = this.clock?.done;
    this.stopClock();
    done?.();
  }

  private pauseChanged() {
    if (this.paused && this.clock?.timer) {
      this.clock.leftMs = this.timeLeft();
      clearTimeout(this.clock.timer);
      delete this.clock.timer;
    }
    this.runClock();
    this.broadcast();
    this.wakeBots();
  }

  private begin(start: State, initialSeed = start.rng) {
    const state = { ...start, inactive: this.inactive };
    this.stopClock();
    clearTimeout(this.botTimer);
    this.pausedByScreen = false;
    this.seed = initialSeed;
    this.game = { mode: "playing", state, shown: state, beats: [] };
    this.openPhase();
  }

  private openPhase() {
    if (this.game.mode !== "playing") return;
    this.game.shown = this.game.state;
    this.startPhaseClock();
    this.broadcast();
    this.wakeBots();
  }

  private startPhaseClock() {
    this.stopClock();
    if (this.game.mode !== "playing" || this.timerMode === "frozen") return;
    const { phase, config } = this.game.state;
    if (phase.at === "over") return;
    const baseMs = config.turnSeconds > 0 ? config.turnSeconds * 1000 : TIMERS[phase.at];
    const ms = scaleMs(baseMs, this.options.timerScale * this.speed);
    if (ms > 0) this.setClock(ms, () => this.expirePhase());
  }

  private expirePhase() {
    if (this.game.mode === "playing") this.follow(expire(this.game.state));
  }

  private playBeats() {
    const { game } = this;
    if (game.mode !== "playing") return;
    const [beat] = game.beats;
    if (!beat) return this.openPhase();
    const dice = diceOf(beat.events[0]!);
    // Bots and disconnected players never block held beats.
    const pending = dice?.owners.filter((id) => !this.seats[id]!.bot && this.seats[id]!.client) ?? [];
    if (dice && pending.length) {
      beat.roll = { kind: dice.kind, pending, rolled: dice.owners.filter((id) => !pending.includes(id)) };
    }
    this.showBeat();
  }

  private duration(beat: Beat) {
    return scaleBeats(this.options.beatScale * this.speed)[beat.key];
  }

  private showBeat() {
    const { game } = this;
    if (game.mode !== "playing") return;
    const beat = game.beats[0]!;
    const durationMs = this.duration(beat);
    for (const viewer of this.viewers()) this.sendBeat(viewer, beat, durationMs);
    if (beat.roll?.pending.length) return;
    const next = () => {
      game.beats.shift();
      this.playBeats();
    };
    if (durationMs) this.setClock(durationMs, next);
    else next();
  }

  private roll(from: PlayerId): CodedError | undefined {
    const { game } = this;
    if (game.mode !== "playing") return NOT_STARTED;
    const roll = game.beats[0]?.roll;
    if (this.paused || !roll?.pending.includes(from)) return;
    this.throwDice([from]);
  }

  private throwDice(players: PlayerId[]) {
    const beat = this.game.mode === "playing" ? this.game.beats[0] : undefined;
    const roll = beat?.roll;
    const thrown = roll?.pending.filter((id) => players.includes(id));
    if (!beat || !roll || !thrown?.length) return;
    beat.roll = { ...roll, pending: roll.pending.filter((id) => !thrown.includes(id)), rolled: [...roll.rolled, ...thrown] };
    this.showBeat();
  }

  private play(from: PlayerId, command: Command): CodedError | undefined {
    const { game } = this;
    if (game.mode !== "playing") return NOT_STARTED;
    if (game.beats.length) return err("waitForReveal", "Wait for the reveal");
    const step = apply(game.state, from, command);
    if ("refused" in step) return err(step.code, step.refused, step.params);
    this.follow(step, from);
  }

  private follow({ state, events }: Step, from?: PlayerId) {
    const { game } = this;
    if (game.mode !== "playing") return;
    const before = game.shown;
    game.state = state;
    if (stageOf(before) !== stageOf(state)) {
      this.stopClock();
      clearTimeout(this.botTimer);
      game.beats = splitBeats(events);
      return this.playBeats();
    }
    game.shown = state;
    for (const viewer of this.viewers()) {
      // Suppress unchanged views so secret picks never notify other players.
      const changed = JSON.stringify(viewFor(before, viewer)) !== JSON.stringify(viewFor(state, viewer));
      if (changed || viewer === from) this.sendView(viewer);
    }
    this.wakeBots();
  }

  private wakeBots() {
    clearTimeout(this.botTimer);
    if (this.game.mode !== "playing" || this.game.beats.length || this.paused) return;
    const fast = this.timerMode === "fast" || this.options.timerScale < 1 || this.options.beatScale < 1;
    this.botTimer = setTimeout(() => this.moveBot(), fast ? 15 : 800);
  }

  private moveBot() {
    if (this.game.mode !== "playing") return;
    const { state } = this.game;
    const attended = this.seats.some(({ client }) => client);
    for (const [id, { bot, inactive }] of this.seats.entries()) {
      const command = bot
        ? chooseBotCommand(viewFor(state, id), this.rng, bot)
        : inactive && attended && chooseIdleCommand(viewFor(state, id), this.rng);
      if (!command) continue;
      if (this.play(id, command) === undefined) return;
    }
  }

  private isDiscuss() {
    return this.game.mode === "playing" && !this.game.beats.length && this.game.state.phase.at === "discuss";
  }

  private whisper(from: PlayerId, to: PlayerId, text: string): CodedError | undefined {
    if (!this.isDiscuss()) return err("whisperOnlyInDiscuss", "You can whisper only during Discuss");
    const target = this.seats[to];
    if (!target || to === from) return err("chooseOtherPlayer", "Choose another player");
    if (target.bot) return;
    if (!target.client) return err("playerDisconnected", `${target.name} is not connected`, { name: target.name });
    this.send(to, { type: "whisper", from, fromName: this.seats[from]!.name, text });
  }

  private control(message: Extract<RoomMessage, { type: "start" | "pause" | "addBot" | "removeBot" | "configure" }>): CodedError | undefined {
    if (message.type === "pause") {
      if (this.game.mode === "lobby") return NOT_STARTED;
      this.pausedByScreen = message.paused;
      return void this.pauseChanged();
    }
    if (this.game.mode === "playing") return STARTED;
    switch (message.type) {
      case "start": return this.start();
      case "configure": {
        const config = { ...this.config, ...message.config };
        if (!configValid(config)) return err("invalidConfig", "These settings are not valid");
        this.config = config;
        break;
      }
      case "addBot":
        if (this.seats.length >= MAX_PLAYERS) return err("roomFull", "The room is full");
        this.addBot(message.kind);
        break;
      case "removeBot":
        if (!this.seats[message.playerId]?.bot) return err("notABot", "This player is not a bot");
        this.reseat(this.seats.filter((_, id) => id !== message.playerId));
    }
    this.broadcast();
  }

  private addBot(bot: BotKind = "random") {
    this.seats.push({ name: botName(this.seats.map(({ name }) => name)), bot });
  }

  private start(): CodedError | undefined {
    if (this.seats.length < MIN_PLAYERS) {
      return err("playerCountRange", `The game needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players`, { min: MIN_PLAYERS, max: MAX_PLAYERS });
    }
    const seed = this.options.seed ?? randomSeed();
    this.begin(newGame(this.seats.map(({ name }) => name), seed, this.config), seed);
  }

  private restart(toLobby = false): CodedError | undefined {
    const { game } = this;
    if (game.mode !== "playing") return NOT_STARTED;
    if (game.beats.length) return err("waitForReveal", "Wait for the reveal");
    if (game.state.phase.at !== "over") return STARTED;
    if (!toLobby) return this.start();
    this.toLobby();
  }

  private toLobby() {
    this.stopClock();
    clearTimeout(this.botTimer);
    this.pausedByScreen = false;
    this.seed = undefined;
    this.game = { mode: "lobby" };
    this.broadcast();
  }

  // Dev mode only: refused by server.ts when devMode is false.

  private jump(preset: string): CodedError | undefined {
    const humans = this.seats.filter(({ client }) => client);
    const names = humans.map(({ name }) => name);
    while (names.length < Math.max(3, MIN_PLAYERS)) names.push(botName(names));
    let state: State;
    try {
      state = buildPresetState(preset, names, randomSeed());
    } catch (error) {
      const message = (error as Error).message;
      return err("devError", message, { message });
    }
    if (state.players.length < humans.length) {
      return err("scenarioPlayerCount", `This scenario requires ${state.players.length} players`, { count: state.players.length });
    }
    this.reseat(state.players.map(({ name }, id) => humans[id] ?? { name, bot: "random" }));
    this.begin(state);
  }

  private devAction({ action, timerMode, players = Math.max(3, MIN_PLAYERS), botKind }: Extract<RoomMessage, { type: "dev_action" }>): CodedError | undefined {
    const { game } = this;
    switch (action) {
      case "fillAndStart":
        if (game.mode === "playing") return STARTED;
        while (this.seats.length < players) this.addBot(botKind);
        return this.start();
      case "resetRoom":
        this.reseat(this.seats.filter(({ client }) => client));
        this.toLobby();
        return;
      case "setTimerMode":
        if (!timerMode) return err("timerModeMissing", "timerMode is missing");
        this.timerMode = timerMode;
        if (game.mode === "playing" && !game.beats.length) this.startPhaseClock();
        this.broadcast();
        return;
      case "expireNow":
        if (game.mode === "lobby") return NOT_STARTED;
        if (game.beats[0]?.roll?.pending.length) this.throwDice(game.beats[0].roll.pending);
        else if (game.beats.length) this.ring();
        else this.expirePhase();
        return;
      case "botWhisper": {
        if (!this.isDiscuss()) return err("botWhisperOnlyInDiscuss", "A bot whisper works only during Discuss");
        const from = this.seats.findIndex(({ bot }) => bot);
        if (from < 0) return err("noBotInGame", "There is no bot in this game");
        this.send(0, { type: "whisper", from, fromName: this.seats[from]!.name, text: BOT_WHISPER });
      }
    }
  }
}
