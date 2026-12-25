import type { BotKind, Command, GameConfig, GameEvent, GameView, PlayerId } from "@game/rules";
import type { ErrorCode, ErrorParams } from "./errors.ts";
import type { TimerMode } from "./timers.ts";

export const MAX_MESSAGE_BYTES = 16 * 1024;
export const MAX_NAME_LEN = 20;
export const MAX_WHISPER_LEN = 140;
/** Also returned for a wrong token so clients clear their saved seat and rejoin cleanly. */
export const ROOM_NOT_FOUND = "Room not found";

export type LobbyPlayer = { id: PlayerId; name: string; bot?: BotKind; connected: boolean };
export type LobbyView = { at: "lobby"; code: string; players: LobbyPlayer[]; localUrl: string; config: GameConfig };

/** While `pending` is non-empty, the beat is held and those players' dice stay masked at 0. */
export type RollPrompt = { kind: "reveal"; pending: PlayerId[]; rolled: PlayerId[] };

export type DevPresetInfo = { id: string; label: string };
export type DevAction = "fillAndStart" | "botWhisper" | "expireNow" | "resetRoom" | "setTimerMode";

export type ClientMessage =
  | Command
  | { type: "create"; seed?: number }
  | { type: "start" }
  | { type: "configure"; config: Partial<GameConfig> }
  | { type: "restart"; toLobby?: boolean }
  | { type: "leave" }
  | { type: "roll" }
  | { type: "pause"; paused: boolean }
  | { type: "addBot"; kind?: BotKind }
  | { type: "removeBot"; playerId: PlayerId }
  | { type: "join"; code: string; name: string }
  | { type: "rejoin"; code: string; token: string }
  | { type: "whisper"; to: PlayerId; text: string }
  | { type: "dev_jump"; preset: string }
  | { type: "dev_action"; action: DevAction; timerMode?: TimerMode; players?: number; botKind?: BotKind };

export type ServerMessage =
  | {
      type: "welcome";
      code: string;
      token: string;
      role: "screen" | "phone";
      playerId?: PlayerId;
    }
  | {
      type: "view";
      view: LobbyView | GameView;
      timeLeftMs?: number;
      paused: boolean;
      timerMode?: TimerMode;
      /** Players away past the grace window: the server plays safe defaults for them. */
      inactive?: PlayerId[];
      /** Populated only in dev mode. */
      devSeed?: number;
      devPresets?: DevPresetInfo[];
      scenarios?: string[];
    }
  | { type: "beat"; events: GameEvent[]; durationMs: number; roll?: RollPrompt }
  | { type: "whisper"; from: PlayerId; fromName: string; text: string }
  | { type: "error"; reason: string; code: ErrorCode; params?: ErrorParams };
